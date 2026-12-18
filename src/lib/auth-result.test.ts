import { describe, expect, it } from "vitest";
import { AuthClientError, throwIfAuthError } from "./auth-result";

describe("throwIfAuthError", () => {
  it("does nothing when the call succeeded", () => {
    expect(() => throwIfAuthError({ error: null })).not.toThrow();
    expect(() => throwIfAuthError({})).not.toThrow();
  });

  it("throws the server error with its message, code and status", () => {
    const result = {
      error: { message: "Invalid token", code: "INVALID_TOKEN", status: 400 },
    };

    let thrown: unknown;
    try {
      throwIfAuthError(result);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(AuthClientError);
    expect(thrown).toMatchObject({ message: "Invalid token", code: "INVALID_TOKEN", status: 400 });
  });

  it("uses the fallback message when the server sent none", () => {
    expect(() => throwIfAuthError({ error: {} }, "Failed to send magic link")).toThrow(
      "Failed to send magic link",
    );
    expect(() => throwIfAuthError({ error: { message: "" } })).toThrow("Request failed");
  });
});
