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

  it("redacts credential-like key-value text", () => {
    const output = sanitizeText(
      "access_token: abc123\nrefresh_token=def456\nCookie: sid=ghi789\nAuthorization: Basic basic-secret\nx-csrf-token: csrf-secret"
    );

    expect(output).toContain("access_token: [REDACTED]");
    expect(output).toContain("refresh_token=[REDACTED]");
    expect(output).toContain("Cookie: [REDACTED]");
    expect(output).toContain("Authorization: [REDACTED]");
    expect(output).toContain("x-csrf-token: [REDACTED]");
    for (const secret of ["abc123", "def456", "ghi789", "basic-secret", "csrf-secret"]) {
      expect(output).not.toContain(secret);
    }
  });
  it("redacts credential labels without consuming following lines", () => {
    const output = sanitizeText(
      [
        "Authorization:",
        "Cookie: sid=cookie-secret",
        "access_token:",
        "refresh_token=refresh-secret",
        "status: success"
      ].join("\n")
    );

    expect(output).toContain("Authorization: [REDACTED]");
    expect(output).toContain("Cookie: [REDACTED]");
    expect(output).toContain("access_token: [REDACTED]");
    expect(output).toContain("refresh_token=[REDACTED]");
    expect(output).toContain("status: success");
    expect(output).not.toContain("cookie-secret");
    expect(output).not.toContain("refresh-secret");
  });

  it("redacts embedded key-value credentials and x-api-key variants", () => {
    const output = sanitizeText(
      [
        "Error: access_token=secret-token",
        "message: refreshToken=refresh-secret",
        "detail Cookie: sid=cookie-secret",
        "foo=bar x-csrf-token=csrf-secret",
        "x-api-key: api-secret"
      ].join("\n")
    );

    expect(output).toContain("access_token=[REDACTED]");
    expect(output).toContain("refreshToken=[REDACTED]");
    expect(output).toContain("Cookie: [REDACTED]");
    expect(output).toContain("x-csrf-token=[REDACTED]");
    expect(output).toContain("x-api-key: [REDACTED]");
    for (const secret of ["secret-token", "refresh-secret", "cookie-secret", "csrf-secret", "api-secret"]) {
      expect(output).not.toContain(secret);
    }
  });

  it("redacts generic token id_token and dotted credential keys", () => {
    const output = sanitizeText("token=plain-token\nid_token=id-secret\npayload.access_token=payload-secret");

    expect(output).toContain("token=[REDACTED]");
    expect(output).toContain("id_token=[REDACTED]");
    expect(output).toContain("payload.access_token=[REDACTED]");
    for (const secret of ["plain-token", "id-secret", "payload-secret"]) {
      expect(output).not.toContain(secret);
    }
  });

  it("redacts credential key-values with bearer or basic schemes", () => {
    const output = sanitizeText(
      [
        "access_token: Bearer abc.def",
        "auth_token=Basic basic-secret",
        "payload.access_token：Bearer payload.secret"
      ].join("\n")
    );

    expect(output).toContain("access_token: [REDACTED]");
    expect(output).toContain("auth_token=[REDACTED]");
    expect(output).toContain("payload.access_token：[REDACTED]");
    for (const secret of ["abc.def", "basic-secret", "payload.secret"]) {
      expect(output).not.toContain(secret);
    }
  });

  it("redacts quoted credential key-values with fullwidth Chinese colons", () => {
    const output = sanitizeText(`{"access_token"："quoted-token"}\n{'refresh_token'：'single-token'}`);

    expect(output).toContain('"access_token"："[REDACTED]"');
    expect(output).toContain("'refresh_token'：'[REDACTED]'");
    expect(output).not.toContain("quoted-token");
    expect(output).not.toContain("single-token");
  });

  it("redacts long quoted values before clipping", () => {
    const longSecret = `secret-${"x".repeat(200)}`;
    const output = sanitizeText(`{"accessToken":"${longSecret}"}`, 40);

    expect(output).toContain('"accessToken":"[REDACTED]"');
    expect(output).not.toContain("secret-xxx");
  });

  it("redacts credential key-values with fullwidth Chinese colons", () => {
    const output = sanitizeText(
      [
        "access_token：token-secret",
        "Cookie：sid=cookie-secret",
        "Authorization：Basic auth-secret",
        "x-auth-token：auth-token-secret",
        "x-api-key：api-key-secret"
      ].join("\n")
    );

    expect(output).toContain("access_token：[REDACTED]");
    expect(output).toContain("Cookie：[REDACTED]");
    expect(output).toContain("Authorization：[REDACTED]");
    expect(output).toContain("x-auth-token：[REDACTED]");
    expect(output).toContain("x-api-key：[REDACTED]");
    for (const secret of ["token-secret", "cookie-secret", "auth-secret", "auth-token-secret", "api-key-secret"]) {
      expect(output).not.toContain(secret);
    }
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

  it("redacts credential header key variants", () => {
    const output = sanitizeHeaders({
      csrfToken: "csrf-camel",
      "xsrf-token": "xsrf-kebab",
      "x-xsrf-token": "xsrf-header",
      accessToken: "access-camel",
      refreshToken: "refresh-camel",
      auth_token: "auth-secret",
      client_secret: "client-secret",
      apiKey: "api-key-secret",
      "x-api-key": "x-api-secret",
      "x-auth-token": "x-auth-secret",
      keep: "ok"
    });

    expect(output.csrfToken).toBe("[REDACTED]");
    expect(output["xsrf-token"]).toBe("[REDACTED]");
    expect(output["x-xsrf-token"]).toBe("[REDACTED]");
    expect(output.accessToken).toBe("[REDACTED]");
    expect(output.refreshToken).toBe("[REDACTED]");
    expect(output.auth_token).toBe("[REDACTED]");
    expect(output.client_secret).toBe("[REDACTED]");
    expect(output.apiKey).toBe("[REDACTED]");
    expect(output["x-api-key"]).toBe("[REDACTED]");
    expect(output["x-auth-token"]).toBe("[REDACTED]");
    expect(output.keep).toBe("ok");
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

  it("redacts nested credential key variants", () => {
    const output = sanitizeObject({
      csrfToken: "csrf-camel",
      csrf_token: "csrf-snake",
      _csrf: "csrf-private",
      "xsrf-token": "xsrf-kebab",
      "x-xsrf-token": "xsrf-header",
      accessToken: "access-camel",
      refreshToken: "refresh-camel",
      auth_token: "auth-secret",
      token: "generic-token",
      id_token: "id-object-secret",
      "payload.access_token": "payload-object-secret",
      apiKey: "api-key-secret",
      "x-api-key": "x-api-secret",
      "x-auth-token": "x-auth-secret",
      nested: {
        client_secret: "client-secret",
        clientSecret: "client-camel-secret",
        keep: "ok"
      }
    }) as Record<string, unknown>;

    expect(output.csrfToken).toBe("[REDACTED]");
    expect(output.csrf_token).toBe("[REDACTED]");
    expect(output._csrf).toBe("[REDACTED]");
    expect(output["xsrf-token"]).toBe("[REDACTED]");
    expect(output["x-xsrf-token"]).toBe("[REDACTED]");
    expect(output.accessToken).toBe("[REDACTED]");
    expect(output.refreshToken).toBe("[REDACTED]");
    expect(output.auth_token).toBe("[REDACTED]");
    expect(output.token).toBe("[REDACTED]");
    expect(output.id_token).toBe("[REDACTED]");
    expect(output["payload.access_token"]).toBe("[REDACTED]");
    expect(output.apiKey).toBe("[REDACTED]");
    expect(output["x-api-key"]).toBe("[REDACTED]");
    expect(output["x-auth-token"]).toBe("[REDACTED]");
    const nested = output.nested as Record<string, unknown>;
    expect(nested.client_secret).toBe("[REDACTED]");
    expect(nested.clientSecret).toBe("[REDACTED]");
    expect(nested.keep).toBe("ok");
  });
});
