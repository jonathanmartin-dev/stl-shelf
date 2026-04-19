import { createFileRoute } from "@tanstack/react-router";
import { db, models, modelFiles, modelVersions, apiKeys } from "@/lib/db";
import { organization, user } from "@/lib/db/schema/auth";
import { eq, and, isNull, desc, count, sum } from "drizzle-orm";
import { getFileSizeLimit, formatBytes, MODEL_EXTENSIONS } from "@/lib/files/limits";
import { getTierConfig, isUnlimited, type SubscriptionTier } from "@/lib/billing/config";
import { validateApiKey, hasScope } from "@/server/middleware/api-key";
import { assertWriteAllowed } from "@/server/services/billing/retention.service";
import { modelCreationService } from "@/server/services/models/model-create.service";

const ALLOWED_EXTENSIONS = new Set<string>(MODEL_EXTENSIONS);

export const Route = createFileRoute("/api/v1/models")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const validation = await validateApiKey(request);
        if (!validation.valid) {
          return Response.json({ error: validation.error }, { status: validation.status });
        }

        try {
          const url = new URL(request.url);
          const limit = Math.min(Number(url.searchParams.get("limit")) || 50, 100);
          const offset = Number(url.searchParams.get("offset")) || 0;

          const modelsList = await db
            .select({
              id: models.id,
              slug: models.slug,
              name: models.name,
              description: models.description,
              currentVersion: models.currentVersion,
              totalVersions: models.totalVersions,
              createdAt: models.createdAt,
              updatedAt: models.updatedAt,
            })
            .from(models)
            .where(
              and(eq(models.organizationId, validation.organizationId), isNull(models.deletedAt)),
            )
            .orderBy(desc(models.updatedAt))
            .limit(limit)
            .offset(offset);

          return Response.json({
            models: modelsList,
            pagination: {
              limit,
              offset,
              hasMore: modelsList.length === limit,
            },
          });
        } catch (error) {
          console.error("API v1 models list error:", error);
          return Response.json({ error: "Internal server error" }, { status: 500 });
        }
      },
      POST: async ({ request }: { request: Request }) => {
        const requestId = crypto.randomUUID();
        const validation = await validateApiKey(request);
        if (!validation.valid) {
          return Response.json(
            { success: false, error: validation.error, requestId },
            { status: validation.status },
          );
        }

        if (
          !hasScope(validation.scopes, "upload") &&
          !hasScope(validation.scopes, "write") &&
          !hasScope(validation.scopes, "*")
        ) {
          return Response.json(
            {
              success: false,
              error: "Insufficient permissions. Required scope: upload or write",
              requestId,
              organizationId: validation.organizationId,
            },
            { status: 403 },
          );
        }

        try {
          const formData = await request.formData();
          const name = (formData.get("name") as string | null)?.trim();
          const description = (formData.get("description") as string | null) || undefined;
          const tagsRaw = (formData.get("tags") as string | null) || "";
          const files = formData
            .getAll("files")
            .filter((file): file is File => file instanceof File);
          const previewImageRaw = formData.get("previewImage");
          const previewImage = previewImageRaw instanceof File ? previewImageRaw : null;

          if (!name) {
            return Response.json(
              { success: false, error: "Missing required field: name", requestId },
              { status: 400 },
            );
          }
          if (files.length === 0) {
            return Response.json(
              { success: false, error: "At least one file is required", requestId },
              { status: 400 },
            );
          }

          let tags: string[] = [];
          if (tagsRaw) {
            try {
              const parsed = JSON.parse(tagsRaw);
              if (!Array.isArray(parsed) || parsed.some((tag) => typeof tag !== "string")) {
                return Response.json(
                  {
                    success: false,
                    error: "Invalid tags format. Must be a JSON string array.",
                    requestId,
                  },
                  { status: 400 },
                );
              }
              tags = parsed;
            } catch {
              return Response.json(
                { success: false, error: "Invalid tags JSON format", requestId },
                { status: 400 },
              );
            }
          }

          for (const file of files) {
            const extension = file.name.split(".").pop()?.toLowerCase() || "";
            if (!ALLOWED_EXTENSIONS.has(extension)) {
              return Response.json(
                {
                  success: false,
                  error: `Invalid file type for ${file.name}. Allowed: ${[...ALLOWED_EXTENSIONS].join(", ")}`,
                  requestId,
                },
                { status: 400 },
              );
            }
            const maxSize = getFileSizeLimit(extension);
            if (file.size > maxSize) {
              return Response.json(
                {
                  success: false,
                  error: `File too large: ${file.name}. ${formatBytes(file.size)} exceeds the ${formatBytes(maxSize)} limit for .${extension} files`,
                  requestId,
                },
                { status: 400 },
              );
            }
          }

          const org = await db.query.organization.findFirst({
            where: eq(organization.id, validation.organizationId),
          });

          if (!org) {
            return Response.json(
              {
                success: false,
                error: "Organization not found",
                requestId,
                organizationId: validation.organizationId,
              },
              { status: 404 },
            );
          }

          const [apiKeyRecord] = await db
            .select({ createdBy: apiKeys.createdBy })
            .from(apiKeys)
            .where(eq(apiKeys.id, validation.apiKeyId))
            .limit(1);

          const ownerCandidates = [apiKeyRecord?.createdBy, org.ownerId].filter(
            (id): id is string => Boolean(id),
          );
          let ownerId: string | null = null;
          for (const candidate of ownerCandidates) {
            const [existingUser] = await db
              .select({ id: user.id })
              .from(user)
              .where(eq(user.id, candidate))
              .limit(1);
            if (existingUser) {
              ownerId = existingUser.id;
              break;
            }
          }
          if (!ownerId) {
            return Response.json(
              {
                success: false,
                error:
                  "Invalid API key owner: created_by and organization owner_id must reference existing users. Fix api_keys.created_by or organization.owner_id.",
                requestId,
                organizationId: validation.organizationId,
              },
              { status: 400 },
            );
          }

          assertWriteAllowed({
            graceDeadline: org.graceDeadline,
            accountDeletionDeadline: org.accountDeletionDeadline,
          });

          // Keep public API behavior aligned with app-internal createModel limits.
          const tier = (org.subscriptionTier as SubscriptionTier) || "free";
          const tierConfig = getTierConfig(tier);

          const [modelCountResult] = await db
            .select({ count: count() })
            .from(models)
            .where(
              and(eq(models.organizationId, validation.organizationId), isNull(models.deletedAt)),
            );

          const currentModelCount = modelCountResult?.count ?? 0;
          const modelLimit = org.modelCountLimit ?? tierConfig.modelCountLimit;
          if (!isUnlimited(modelLimit) && currentModelCount >= modelLimit) {
            return Response.json(
              {
                success: false,
                error: `Model limit reached. Your ${tierConfig.name} plan allows ${modelLimit} model(s). Upgrade to add more models.`,
                requestId,
                organizationId: validation.organizationId,
              },
              { status: 403 },
            );
          }

          const [storageResult] = await db
            .select({ total: sum(modelFiles.size) })
            .from(modelFiles)
            .innerJoin(modelVersions, eq(modelFiles.versionId, modelVersions.id))
            .innerJoin(models, eq(modelVersions.modelId, models.id))
            .where(
              and(eq(models.organizationId, validation.organizationId), isNull(models.deletedAt)),
            );

          const currentStorage = Number(storageResult?.total ?? 0);
          const totalFileSize = files.reduce((acc, file) => acc + file.size, 0);
          const storageLimit = org.storageLimit ?? tierConfig.storageLimit;
          if (currentStorage + totalFileSize > storageLimit) {
            const limitMB = (storageLimit / 1_048_576).toFixed(0);
            return Response.json(
              {
                success: false,
                error: `Storage limit exceeded. Your ${tierConfig.name} plan allows ${limitMB} MB. Upgrade for more storage.`,
                requestId,
                organizationId: validation.organizationId,
              },
              { status: 403 },
            );
          }

          const inputSummary = {
            name,
            description: description ?? null,
            fileCount: files.length,
            fileNames: files.map((f) => f.name),
            totalBytes: totalFileSize,
          };

          const result = await modelCreationService.createModel({
            organizationId: validation.organizationId,
            ownerId,
            name,
            description: description || null,
            tags: Array.from(new Set(tags)),
            files,
            previewImage: previewImage ?? undefined,
            ipAddress: request.headers.get("x-forwarded-for") || null,
          });

          const [persisted] = await db
            .select({
              id: models.id,
              organizationId: models.organizationId,
              ownerId: models.ownerId,
              name: models.name,
              description: models.description,
              slug: models.slug,
              currentVersion: models.currentVersion,
              totalVersions: models.totalVersions,
              createdAt: models.createdAt,
              updatedAt: models.updatedAt,
              deletedAt: models.deletedAt,
            })
            .from(models)
            .where(eq(models.id, result.modelId))
            .limit(1);

          if (!persisted || persisted.deletedAt) {
            console.error("API v1 model create: row missing after insert", {
              requestId,
              modelId: result.modelId,
              organizationId: validation.organizationId,
            });
            return Response.json(
              {
                success: false,
                error: "Model insert did not persist; check DATABASE_URL and server logs",
                requestId,
                modelId: result.modelId,
              },
              { status: 500 },
            );
          }

          console.info("API v1 model created", {
            requestId,
            organizationId: persisted.organizationId,
            modelId: persisted.id,
            ownerId: persisted.ownerId,
            fileCount: result.files.length,
          });

          const uniqueTags = Array.from(new Set(tags));
          return Response.json(
            {
              success: true,
              requestId,
              message: "Model created and verified in database",
              organizationId: persisted.organizationId,
              ownerId: persisted.ownerId,
              model: {
                id: persisted.id,
                slug: persisted.slug,
                name: persisted.name,
                description: persisted.description,
                currentVersion: persisted.currentVersion,
                totalVersions: persisted.totalVersions,
                createdAt: persisted.createdAt.toISOString(),
                updatedAt: persisted.updatedAt.toISOString(),
                versionId: result.versionId,
                initialVersionLabel: result.version,
              },
              tags: uniqueTags,
              files: result.files,
              fileCount: result.files.length,
              storageRoot: result.storageRoot,
              inputSummary,
              persisted: true,
              // Backward-compatible flat fields
              modelId: result.modelId,
              versionId: result.versionId,
              version: result.version,
              slug: result.slug,
              createdAt: result.createdAt.toISOString(),
            },
            { status: 201 },
          );
        } catch (error) {
          console.error("API v1 model create error:", error);
          if (error instanceof Error) {
            return Response.json(
              { success: false, error: error.message, requestId },
              { status: 400 },
            );
          }
          return Response.json(
            { success: false, error: "Internal server error", requestId },
            { status: 500 },
          );
        }
      },
    },
  },
});
