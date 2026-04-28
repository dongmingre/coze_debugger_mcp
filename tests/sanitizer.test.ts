import { describe, expect, it } from "vitest";
import { sanitizeHeaders, sanitizeObject, sanitizeText } from "../src/trace/sanitizer.js";

describe("sanitizeText", () => {
  it("redacts bearer tokens, emails, and phone numbers", () => {
    const input = "Bearer abc.def.ghi email test@example.com phone 13812345678";
    const output = sanitizeText(input);

    expect(output).not.toContain("abc.def.ghi");
    expect(output).not.toContain("test@example.com");
    expect(output).not.toContain("13812345678");
    expect(output).toContain("[REDACTED]");
  });
});

describe("sanitizeHeaders", () => {
  it("redacts authorization and cookie-like headers", () => {
    const output = sanitizeHeaders({
      authorization: "Bearer secret-token",
      cookie: "sid=123",
      "x-csrf-token": "csrf-value",
      accept: "application/json"
    });

    expect(output.authorization).toBe("[REDACTED]");
    expect(output.cookie).toBe("[REDACTED]");
    expect(output["x-csrf-token"]).toBe("[REDACTED]");
    expect(output.accept).toBe("application/json");
  });
});

describe("sanitizeObject", () => {
  it("redacts nested token, password, and session fields", () => {
    const output = sanitizeObject({
      access_token: "token-1",
      nested: { password: "pass-1", session: "sess-1" },
      keep: "ok"
    }) as Record<string, unknown>;

    expect(output.access_token).toBe("[REDACTED]");
    expect((output.nested as Record<string, unknown>).password).toBe("[REDACTED]");
    expect((output.nested as Record<string, unknown>).session).toBe("[REDACTED]");
    expect(output.keep).toBe("ok");
  });
});
