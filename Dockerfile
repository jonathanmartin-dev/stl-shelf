# Build from the repository root (docker build context = this repo).
# Example: make build / docker buildx build -f Dockerfile .

# syntax=docker/dockerfile:1
# Public Turnstile site key — required at *build* time: signup/login read
# import.meta.env.VITE_TURNSTILE_SITE_KEY (Vite inlines it into the client bundle).
ARG VITE_TURNSTILE_SITE_KEY=

FROM oven/bun:1.3.5 AS build
WORKDIR /app
# Build runs as root (package installs); keep Bun’s download cache on a BuildKit cache mount.
ENV BUN_INSTALL_CACHE_DIR=/cache/bun-install

ARG VITE_TURNSTILE_SITE_KEY
ENV VITE_TURNSTILE_SITE_KEY=${VITE_TURNSTILE_SITE_KEY}

COPY package.json bun.lock ./
RUN --mount=type=cache,target=/cache/bun-install \
  bun install --frozen-lockfile

COPY . .

# Persist Vite’s pre-bundle cache (speeds repeat builds when lockfile + deps unchanged).
RUN --mount=type=cache,target=/app/node_modules/.vite \
  bun run build

FROM oven/bun:1.3.5 AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY package.json bun.lock ./
RUN --mount=type=cache,target=/cache/bun-install \
  bun install --frozen-lockfile --production

COPY --from=build /app/dist ./dist
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/bun.lock ./bun.lock
COPY --from=build /app/server.ts ./server.ts
COPY --from=build /app/drizzle ./drizzle
COPY --from=build /app/drizzle.config.ts ./drizzle.config.ts
COPY --from=build /app/src/lib/db ./src/lib/db
# `bun run start` / `db:migrate` run scripts/migrate.ts, which imports @/lib/db/migrations via tsconfig paths.
COPY --from=build /app/scripts/migrate.ts ./scripts/migrate.ts
COPY --from=build /app/tsconfig.json ./tsconfig.json

EXPOSE 3000
USER bun
CMD ["bun", "run", "start"]
