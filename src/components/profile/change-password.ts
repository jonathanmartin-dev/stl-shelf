type ChangePasswordError = { code?: string; message?: string };

export type ChangePasswordDeps = {
  /** Better Auth client call: resolves with `{ error }` on rejection, it does not throw. */
  changePassword: (input: {
    currentPassword: string;
    newPassword: string;
  }) => Promise<{ error: ChangePasswordError | null }>;
  revokeOtherSessions: () => Promise<unknown>;
};

/**
 * Changes the password, then signs out every other session.
 * Returns null on success, or the message to show when the server rejected the change.
 * Other sessions are only revoked once the password has actually changed.
 */
export async function changePasswordAndRevokeOtherSessions(
  deps: ChangePasswordDeps,
  value: { currentPassword: string; newPassword: string },
): Promise<string | null> {
  const { error } = await deps.changePassword({
    currentPassword: value.currentPassword,
    newPassword: value.newPassword,
  });

  if (error) {
    return error.code === "INVALID_PASSWORD"
      ? "Current password is incorrect"
      : error.message || "Failed to change password";
  }

  await deps.revokeOtherSessions();
  return null;
}
