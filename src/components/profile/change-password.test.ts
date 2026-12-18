import { describe, expect, it, vi } from "vitest";
import { changePasswordAndRevokeOtherSessions } from "./change-password";

const value = { currentPassword: "old-password", newPassword: "new-password" };

describe("changePasswordAndRevokeOtherSessions", () => {
  it("revokes other sessions and reports success when the change is accepted", async () => {
    const changePassword = vi.fn().mockResolvedValue({ error: null });
    const revokeOtherSessions = vi.fn().mockResolvedValue(undefined);

    const result = await changePasswordAndRevokeOtherSessions(
      { changePassword, revokeOtherSessions },
      value,
    );

    expect(result).toBeNull();
    expect(changePassword).toHaveBeenCalledWith(value);
    expect(revokeOtherSessions).toHaveBeenCalledTimes(1);
  });

  it("reports a wrong current password and leaves other sessions alone", async () => {
    const changePassword = vi.fn().mockResolvedValue({
      error: { code: "INVALID_PASSWORD", message: "Invalid password" },
    });
    const revokeOtherSessions = vi.fn();

    const result = await changePasswordAndRevokeOtherSessions(
      { changePassword, revokeOtherSessions },
      value,
    );

    expect(result).toBe("Current password is incorrect");
    expect(revokeOtherSessions).not.toHaveBeenCalled();
  });

  it("passes through other server messages, with a fallback when there is none", async () => {
    const revokeOtherSessions = vi.fn();

    const tooShort = await changePasswordAndRevokeOtherSessions(
      {
        changePassword: vi.fn().mockResolvedValue({
          error: { code: "PASSWORD_TOO_SHORT", message: "Password too short" },
        }),
        revokeOtherSessions,
      },
      value,
    );
    const unknown = await changePasswordAndRevokeOtherSessions(
      { changePassword: vi.fn().mockResolvedValue({ error: {} }), revokeOtherSessions },
      value,
    );

    expect(tooShort).toBe("Password too short");
    expect(unknown).toBe("Failed to change password");
    expect(revokeOtherSessions).not.toHaveBeenCalled();
  });
});
