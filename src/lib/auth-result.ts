type AuthResultError = { message?: string; code?: string; status?: number };

/** An error the auth server returned for a Better Auth client call. */
export class AuthClientError extends Error {
  readonly code?: string;
  readonly status?: number;

  constructor(error: AuthResultError, fallbackMessage: string) {
    super(error.message || fallbackMessage);
    this.name = "AuthClientError";
    this.code = error.code;
    this.status = error.status;
  }
}

/**
 * Better Auth client calls resolve with `{ data, error }` and do not throw when the
 * server rejects the request, so `await authClient.x()` inside a try/catch never
 * reaches the catch. Pass the awaited result through this to turn a returned error
 * into a thrown `AuthClientError`.
 */
export function throwIfAuthError(
  result: { error?: AuthResultError | null },
  fallbackMessage = "Request failed",
): void {
  if (result.error) {
    throw new AuthClientError(result.error, fallbackMessage);
  }
}
