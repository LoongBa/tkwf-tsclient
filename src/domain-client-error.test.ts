import { describe, it, expect } from "vitest";
import { DomainClientError, toErrorCode } from "./domain-client-error";

describe("DomainClientError", () => {
  it("sets name to DomainClientError", () => {
    const err = new DomainClientError("oops", "SERVER_ERROR");
    expect(err.name).toBe("DomainClientError");
  });

  it("stores message and code", () => {
    const err = new DomainClientError("not found", "NOT_FOUND");
    expect(err.message).toBe("not found");
    expect(err.code).toBe("NOT_FOUND");
  });

  it("stores cause when provided", () => {
    const cause = new Error("underlying");
    const err = new DomainClientError("wrapped", "SERVER_ERROR", cause);
    expect(err.cause).toBe(cause);
  });

  it("works with undefined cause", () => {
    const err = new DomainClientError("no cause", "UNKNOWN");
    expect(err.cause).toBeUndefined();
  });

  it("supports instanceof check", () => {
    const err = new DomainClientError("test", "VALIDATION_ERROR");
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(DomainClientError);
  });
});

describe("toErrorCode", () => {
  it("returns AUTH_EXPIRED for status 401", () => {
    expect(toErrorCode(401)).toBe("AUTH_EXPIRED");
  });

  it("returns RATE_LIMITED for status 429", () => {
    expect(toErrorCode(429)).toBe("RATE_LIMITED");
  });

  it("returns SERVER_ERROR for 500 and above", () => {
    expect(toErrorCode(500)).toBe("SERVER_ERROR");
    expect(toErrorCode(502)).toBe("SERVER_ERROR");
    expect(toErrorCode(503)).toBe("SERVER_ERROR");
  });

  it("returns NOT_FOUND for status 404", () => {
    expect(toErrorCode(404)).toBe("NOT_FOUND");
  });

  it("returns VALIDATION_ERROR when graphql errors have VALIDATION_ERROR code in extensions", () => {
    const graphqlErrors = [
      {
        message: "some error",
        extensions: { code: "VALIDATION_ERROR" },
      },
    ];
    expect(toErrorCode(200, graphqlErrors)).toBe("VALIDATION_ERROR");
  });

  it("returns VALIDATION_ERROR when graphql error message contains validation (case-insensitive)", () => {
    const graphqlErrors = [
      {
        message: "Validation failed: name is required",
      },
    ];
    expect(toErrorCode(200, graphqlErrors)).toBe("VALIDATION_ERROR");
  });

  // V1.0.15: 开放业务码透传——REST 错误体 {"error":"<业务码>"}
  it("passes through open business code from body.error on non-fixed 4xx (400)", () => {
    expect(toErrorCode(400, undefined, JSON.stringify({ error: "channel_mismatch", message: "请从当前商户公众号进入" })))
      .toBe("channel_mismatch");
  });

  it("passes through open business code on 404-shaped body when status not fixed", () => {
    // 404 固定映射优先 → 不透传
    expect(toErrorCode(404, undefined, JSON.stringify({ error: "tenant_mismatch" }))).toBe("NOT_FOUND");
  });

  it("keeps fixed status mapping priority over body.error (403/429/5xx)", () => {
    expect(toErrorCode(403, undefined, JSON.stringify({ error: "member_disabled" }))).toBe("FORBIDDEN");
    expect(toErrorCode(429, undefined, JSON.stringify({ error: "TICKET_RATE_LIMITED" }))).toBe("RATE_LIMITED");
    expect(toErrorCode(502, undefined, JSON.stringify({ error: "proxy_error" }))).toBe("SERVER_ERROR");
  });

  it("ignores non-string / missing body.error and falls back to UNKNOWN", () => {
    expect(toErrorCode(400, undefined, JSON.stringify({ error: { code: "x" } }))).toBe("UNKNOWN");
    expect(toErrorCode(400, undefined, JSON.stringify({ message: "plain" }))).toBe("UNKNOWN");
    expect(toErrorCode(400, undefined, "not-json{")).toBe("UNKNOWN");
    expect(toErrorCode(400)).toBe("UNKNOWN");
  });

  it("returns FORBIDDEN for status 403", () => {
    expect(toErrorCode(403)).toBe("FORBIDDEN");
  });

  it("returns UNKNOWN for non-matching status without graphql errors", () => {
    expect(toErrorCode(418)).toBe("UNKNOWN");
  });

  it("returns UNKNOWN when graphql errors array is empty", () => {
    expect(toErrorCode(400, [])).toBe("UNKNOWN");
  });

  it("handle null or non-object entries in graphql errors gracefully", () => {
    const graphqlErrors = [null, "string error", 42];
    expect(toErrorCode(400, graphqlErrors)).toBe("UNKNOWN");
  });

  it("maps AUTH_FAILED server code to canonical AUTH_FAILED (no legacy AUTH_EXPIRED alias)", () => {
    const graphqlErrors = [
      { message: "invalid credentials", extensions: { code: "AUTH_FAILED" } },
    ];
    expect(toErrorCode(200, graphqlErrors)).toBe("AUTH_FAILED");
  });

  it("maps NOT_FOUND server code from extensions", () => {
    const graphqlErrors = [
      { message: "resource not found", extensions: { code: "NOT_FOUND" } },
    ];
    expect(toErrorCode(200, graphqlErrors)).toBe("NOT_FOUND");
  });

  it("maps FORBIDDEN server code from extensions", () => {
    const graphqlErrors = [
      { message: "insufficient permissions", extensions: { code: "FORBIDDEN" } },
    ];
    expect(toErrorCode(200, graphqlErrors)).toBe("FORBIDDEN");
  });

  it("detects NOT_FOUND from error message text", () => {
    const graphqlErrors = [{ message: "Entity not found: Order#42" }];
    expect(toErrorCode(200, graphqlErrors)).toBe("NOT_FOUND");
  });

  it("detects FORBIDDEN from error message text", () => {
    const graphqlErrors = [{ message: "Forbidden: admin role required" }];
    expect(toErrorCode(200, graphqlErrors)).toBe("FORBIDDEN");
  });

  it("detects UNAUTHORIZED from error message text", () => {
    const graphqlErrors = [{ message: "Unauthorized access" }];
    expect(toErrorCode(200, graphqlErrors)).toBe("AUTH_EXPIRED");
  });

  it("prefers status-based code over graphql error codes", () => {
    const graphqlErrors = [
      { message: "validation error", extensions: { code: "VALIDATION_ERROR" } },
    ];
    // 401 takes priority even with validation errors
    expect(toErrorCode(401, graphqlErrors)).toBe("AUTH_EXPIRED");
    expect(toErrorCode(500, graphqlErrors)).toBe("SERVER_ERROR");
  });

  describe("CONFLICT", () => {
    it("returns CONFLICT for status 409", () => {
      expect(toErrorCode(409)).toBe("CONFLICT");
    });

    it("maps CONFLICT server code from extensions", () => {
      const graphqlErrors = [
        { message: "duplicate entry", extensions: { code: "CONFLICT" } },
      ];
      expect(toErrorCode(200, graphqlErrors)).toBe("CONFLICT");
    });
  });

  describe("TIMEOUT", () => {
    it("returns TIMEOUT for status 408", () => {
      expect(toErrorCode(408)).toBe("TIMEOUT");
    });

    it("returns TIMEOUT for status 504", () => {
      expect(toErrorCode(504)).toBe("TIMEOUT");
    });

    it("maps TIMEOUT server code from extensions", () => {
      const graphqlErrors = [
        { message: "operation timed out", extensions: { code: "TIMEOUT" } },
      ];
      expect(toErrorCode(200, graphqlErrors)).toBe("TIMEOUT");
    });
  });

  describe("V1.0.12 外部 IdP（400 + responseBody errorCode 提前返回）", () => {
    it("400 + body errorCode INVALID_ARGUMENT → INVALID_ARGUMENT", () => {
      expect(toErrorCode(400, undefined, '{"errorCode":"INVALID_ARGUMENT"}')).toBe("INVALID_ARGUMENT");
    });

    it("400 + body errorCode JWT_SESSION_INVALID → JWT_SESSION_INVALID", () => {
      expect(toErrorCode(400, undefined, '{"errorCode":"JWT_SESSION_INVALID"}')).toBe("JWT_SESSION_INVALID");
    });

    it("回落：400 无 body → 既有路径（无 graphqlErrors → UNKNOWN）", () => {
      expect(toErrorCode(400)).toBe("UNKNOWN");
    });

    it("回落：400 无 body errorCode 但 graphqlErrors 有 extensions.code → 既有 GraphQL 映射仍生效", () => {
      const graphqlErrors = [
        { message: "resource not found", extensions: { code: "NOT_FOUND" } },
      ];
      expect(toErrorCode(400, graphqlErrors)).toBe("NOT_FOUND");
    });
  });

  describe("V1.1.0 ProblemDetails errorCode 通用透传（P0-2 闭环）", () => {
    it("400 + errorCode TICKET_INVALID → TICKET_INVALID（票据族不再落 UNKNOWN）", () => {
      expect(toErrorCode(400, undefined, '{"type":"problem","errorCode":"TICKET_INVALID"}')).toBe("TICKET_INVALID");
    });

    it("400 + errorCode ACCOUNT_FROZEN / ACCOUNT_DISABLED → 原样透传（redeem 冻结/禁用 400 分支）", () => {
      expect(toErrorCode(400, undefined, '{"errorCode":"ACCOUNT_FROZEN"}')).toBe("ACCOUNT_FROZEN");
      expect(toErrorCode(400, undefined, '{"errorCode":"ACCOUNT_DISABLED"}')).toBe("ACCOUNT_DISABLED");
    });

    it("既有硬编码优先不回退：400 + errorCode INVALID_ARGUMENT / JWT_SESSION_INVALID 保持", () => {
      expect(toErrorCode(400, undefined, '{"errorCode":"INVALID_ARGUMENT"}')).toBe("INVALID_ARGUMENT");
      expect(toErrorCode(400, undefined, '{"errorCode":"JWT_SESSION_INVALID"}')).toBe("JWT_SESSION_INVALID");
    });

    it("errorCode 优先于 error：400 同时携带两键 → 取 errorCode（平台信封在 DMP 简信封之前）", () => {
      expect(toErrorCode(400, undefined, '{"errorCode":"TICKET_INVALID","error":"rate_limited"}')).toBe("TICKET_INVALID");
    });

    it("回落：400 + errorCode 非字符串 → 走 body.error 分支（DMP 简信封不受影响）", () => {
      expect(toErrorCode(400, undefined, '{"errorCode":123,"error":"chaptcha_failed"}')).toBe("chaptcha_failed");
      expect(toErrorCode(400, undefined, '{"errorCode":123}')).toBe("UNKNOWN");
    });

    it("429 + errorCode TICKET_RATE_LIMITED → RATE_LIMITED（固定状态映射优先，语义等价可接受）", () => {
      expect(toErrorCode(429, undefined, '{"errorCode":"TICKET_RATE_LIMITED"}')).toBe("RATE_LIMITED");
    });

    it("兜底：非 400 未固定状态（422）+ errorCode → 通用透传", () => {
      expect(toErrorCode(422, undefined, '{"errorCode":"TICKET_INVALID"}')).toBe("TICKET_INVALID");
    });

    it("401 特殊分支不回退：AUTH_FAILED / AUTH_REQUIRED 识别保持", () => {
      expect(toErrorCode(401, undefined, '{"errorCode":"AUTH_FAILED"}')).toBe("AUTH_FAILED");
      expect(toErrorCode(401, undefined, '{"errorCode":"AUTH_REQUIRED"}')).toBe("AUTH_REQUIRED");
    });

    it("v4.10.185 C-27: GraphQL extensions.code INVALID_ARGUMENT maps canonically (17-code snapshot)", () => {
      expect(toErrorCode(200, [{ message: "Invalid pagination cursor", extensions: { code: "INVALID_ARGUMENT" } }]))
        .toBe("INVALID_ARGUMENT");
    });
  });
});
