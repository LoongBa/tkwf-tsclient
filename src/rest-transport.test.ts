import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { RestTransport, diffRestRouting, type RestTransportOptions, type TkwfRestOperationMeta } from "./rest-transport";

interface RestVectorCase {
  name: string;
  field: string;
  type: "query" | "mutation";
  variables?: Record<string, unknown>;
  selection?: string;
  restModulePrefixes?: Record<string, string>;
  restUrlMap?: Record<string, string>;
  pathPrefix?: string;
  expectUrl?: string;
  expectMethod?: string;
  expectBody?: string | null;
  expectContentType?: string | null;
  expectError?: string;
}

interface RestPrefixDiagnosticCase {
  name: string;
  pathPrefix?: string;
  diagnosticPrefix?: string;
  restModulePrefixes?: Record<string, string> | null;
  fields: string[];
  expectDrifts: Array<{
    kind: string; moduleKey: string | null;
    clientValue: string; serverValue: string | null;
  }>;
}

interface RestFixture {
  fixtureVersion: number;
  operations: Record<string, TkwfRestOperationMeta>;
  cases: RestVectorCase[];
  prefixDiagnostics: { manifest: Record<string, unknown>; cases: RestPrefixDiagnosticCase[] };
}

const REST_FIXTURE = JSON.parse(
  readFileSync(fileURLToPath(new URL("../test-fixtures/rest/rest-vectors.json", import.meta.url)), "utf8"),
) as RestFixture;

/** v4.10.174: 测试默认注入 IR rest 元数据（生成侧整链覆盖见 codegen tests + vectors）。 */
function restTransport(options: RestTransportOptions = {}): RestTransport {
  return new RestTransport({
    url: "http://localhost:5000",
    restOperations: REST_FIXTURE.operations,
    restPrefixDiagnostics: "off",
    ...options,
  });
}

function mockFetch(data: unknown, status = 200, headers: Headers = new Headers()) {
  return vi.mocked(fetch).mockResolvedValueOnce({
    ok: status >= 200 && status < 300,
    status,
    text: () => Promise.resolve(JSON.stringify(data)),
    json: () => Promise.resolve(data),
    headers,
  } as Response);
}

describe("RestTransport", () => {
  beforeEach(() => {
    vi.spyOn(globalThis, "fetch").mockImplementation(
      () => Promise.resolve(new Response()),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("GET (query)", () => {
    it("sends GET request with correct URL", async () => {
      const fetchMock = mockFetch([{ id: 1, name: "Alice" }]);
      const transport = restTransport({ url: "http://localhost:5000" });

      await transport.execute({
        field: "users",
        type: "query",
      });

      expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:5000/api/users");
      expect(fetchMock.mock.calls[0][1]?.method).toBe("GET");
    });

    it("appends variables as query string", async () => {
      const fetchMock = mockFetch({ items: [] });
      const transport = restTransport({ url: "http://localhost:5000" });

      await transport.execute({
        field: "users",
        type: "query",
        variables: { page: 1, size: 20 },
      });

      const url = fetchMock.mock.calls[0][0] as string;
      expect(url).toContain("page=1");
      expect(url).toContain("size=20");
      expect(fetchMock.mock.calls[0][1]?.method).toBe("GET");
    });

    it("sends sessionKey as header", async () => {
      const fetchMock = mockFetch({ ok: true });
      const transport = restTransport({ url: "http://localhost:5000" });

      await transport.execute({
        field: "users",
        type: "query",
        sessionKey: "sk_test",
      });

      const headers = (fetchMock.mock.calls[0][1] as Record<string, unknown>).headers as Record<string, string>;
      expect(headers["X-Session-Key"]).toBe("sk_test");
    });

    it("ignores GraphQL selection on meta path (no ?fields projection)", async () => {
      const fetchMock = mockFetch({ items: [] });
      const transport = restTransport({ url: "http://localhost:5000" });

      await transport.execute({
        field: "users",
        type: "query",
        selection: "{ Id Name Amount }",
      });

      const url = fetchMock.mock.calls[0][0] as string;
      expect(url).toBe("http://localhost:5000/api/users");
      expect(url).not.toContain("fields=");
    });

    it("keeps declared Query variables only (selection ignored on meta path)", async () => {
      const fetchMock = mockFetch({ items: [] });
      const transport = restTransport({ url: "http://localhost:5000" });

      await transport.execute({
        field: "users",
        type: "query",
        variables: { page: 1 },
        selection: "{Id,Name}",
      });

      const url = fetchMock.mock.calls[0][0] as string;
      expect(url).toBe("http://localhost:5000/api/users?page=1");
      expect(url).not.toContain("fields=");
    });
  });

  describe("REST IR vectors (v4.10.174 / ADR159)", () => {
    for (const vector of REST_FIXTURE.cases) {
      it(vector.name, async () => {
        const fetchMock = mockFetch({ ok: true });
        fetchMock.mockClear();
        const transport = restTransport({
          url: "http://localhost:5000",
          ...(vector.restModulePrefixes ? { restModulePrefixes: vector.restModulePrefixes } : {}),
          ...(vector.restUrlMap ? { urlMap: vector.restUrlMap } : {}),
          ...(vector.pathPrefix !== undefined ? { pathPrefix: vector.pathPrefix } : {}),
        });
        const operation = {
          field: vector.field,
          type: vector.type,
          ...(vector.variables !== undefined ? { variables: vector.variables } : {}),
          ...(vector.selection !== undefined ? { selection: vector.selection } : {}),
        };
        if (vector.expectError) {
          await expect(transport.execute(operation)).rejects.toMatchObject({ code: vector.expectError });
          expect(fetchMock).not.toHaveBeenCalled();
          return;
        }
        await transport.execute(operation);
        const call = fetchMock.mock.calls[0];
        const init = call[1] as Record<string, unknown>;
        expect(call[0]).toBe(`http://localhost:5000${vector.expectUrl}`);
        expect(init.method).toBe(vector.expectMethod);
        expect(init.body).toBe(vector.expectBody ?? undefined);
        const headers = init.headers as Record<string, string>;
        expect(headers["Content-Type"] ?? null).toBe(vector.expectContentType ?? null);
      });
    }

    it("rejects empty module key in restModulePrefixes at construction", () => {
      expect(() => restTransport({
        url: "http://localhost:5000",
        restModulePrefixes: { "": "x" },
      })).toThrowError(/empty module key/);
    });
  });

  describe("REST fail-loud edges (v4.10.174)", () => {
    it("GET + Body query rejects INVALID_ARGUMENT before fetch (dead explicitBodyQueries path removed)", async () => {
      const fetchMock = mockFetch({ items: [] });
      const transport = restTransport({ url: "http://localhost:5000" });
      await expect(transport.execute({
        field: "getMyCoupons",
        type: "query",
        variables: { page: 1, request: { status: "open" } },
      })).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("missing rest metadata without urlMap fails loud with migration hint", async () => {
      const fetchMock = mockFetch({ ok: true });
      const transport = restTransport({ url: "http://localhost:5000" });
      await expect(transport.execute({
        field: "ghostOperation",
        type: "query",
      })).rejects.toThrowError(/no rest metadata.*restOperations/);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("legacy urlMap escape without meta keeps GET variables + selection (?fields) behavior", async () => {
      const fetchMock = mockFetch({ items: [] });
      const transport = restTransport({
        url: "http://localhost:5000",
        urlMap: { legacyUsers: "/legacy/users" },
      });
      await transport.execute({
        field: "legacyUsers",
        type: "query",
        variables: { page: 1 },
        selection: "{ Id Name }",
      });
      const url = decodeURIComponent(fetchMock.mock.calls[0][0] as string);
      expect(url).toContain("/legacy/users?");
      expect(url).toContain("page=1");
      expect(url).toContain("fields=Id,Name");
      expect(fetchMock.mock.calls[0][1]?.method).toBe("GET");
    });

    it("rejects prototype-chain binding sources (constructor/__proto__) as INVALID_ARGUMENT", async () => {
      const fetchMock = mockFetch({ ok: true });
      for (const source of ["constructor", "__proto__", "toString"]) {
        const transport = new RestTransport({
          url: "http://localhost:5000",
          restOperations: {
            poisoned: {
              method: "GET",
              route: "/poison",
              moduleKey: "",
              moduleDefaultPrefix: "",
              bindings: [
                {
                  name: "q",
                  source: source as unknown as "Query",
                  wireName: "q",
                  isBodyWrapper: false,
                },
              ],
            },
          },
        });
        await expect(transport.execute({ field: "poisoned", type: "query" }))
          .rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
      }
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("never reads inherited variable properties (constructor/toString/__proto__ own-property only)", async () => {
      const fetchMock = mockFetch({ ok: true });
      const transport = new RestTransport({
        url: "http://localhost:5000",
        restPrefixDiagnostics: "off",
        restOperations: {
          safeQuery: {
            method: "GET",
            route: "/safe",
            moduleKey: "",
            moduleDefaultPrefix: "",
            bindings: [
              { name: "toString", source: "Query", wireName: "q", isBodyWrapper: false },
            ],
          },
          protoRoute: {
            method: "GET",
            route: "/v/{__proto__}",
            moduleKey: "",
            moduleDefaultPrefix: "",
            bindings: [
              { name: "__proto__", source: "Route", wireName: "__proto__", isBodyWrapper: false },
            ],
          },
        },
      });
      await transport.execute({ field: "safeQuery", type: "query", variables: {} });
      expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:5000/api/safe");

      mockFetch({ ok: true });
      const protoVars = JSON.parse('{"__proto__": 5}') as Record<string, unknown>;
      await transport.execute({ field: "protoRoute", type: "query", variables: protoVars });
      expect(fetchMock.mock.calls[1][0]).toBe("http://localhost:5000/api/v/5");
    });

    it("normalizes cyclic/BigInt Body serialization failures to INVALID_ARGUMENT", async () => {
      const fetchMock = mockFetch({ ok: true });
      const transport = restTransport({ url: "http://localhost:5000" });
      const cyclic: Record<string, unknown> = {};
      cyclic.self = cyclic;
      await expect(transport.execute({
        field: "bodyPost",
        type: "mutation",
        variables: { payload: cyclic },
      })).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
      await expect(transport.execute({
        field: "bodyPost",
        type: "mutation",
        variables: { payload: 10n },
      })).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("rejects whitespace-padded module keys and non-string prefix values at construction", () => {
      expect(() => restTransport({
        url: "http://localhost:5000",
        restModulePrefixes: { " AuthCenter ": "auth" },
      })).toThrowError(/leading or trailing whitespace/);
      expect(() => restTransport({
        url: "http://localhost:5000",
        restModulePrefixes: { AuthCenter: 42 as unknown as string },
      })).toThrowError(/must be a string/);
    });

    it("builtin auth/sms/* keeps fixed POST even when urlMap is provided and type is query", async () => {
      const fetchMock = mockFetch({ ok: true });
      const transport = restTransport({
        url: "http://localhost:5000",
        urlMap: { "auth/sms/chaptcha": "/m/1/api/auth/sms/chaptcha" },
      });
      await transport.execute({
        field: "auth/sms/chaptcha",
        type: "query",
        variables: { a: 1 },
      });
      expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:5000/m/1/api/auth/sms/chaptcha");
      expect(fetchMock.mock.calls[0][1]?.method).toBe("POST");
      expect(fetchMock.mock.calls[0][1]?.body).toBe('{"a":1}');
    });
  });

  describe("POST (mutation)", () => {
    it("sends POST request with meta route and Body binding JSON body", async () => {
      const fetchMock = mockFetch({ success: true });
      const transport = restTransport({ url: "http://localhost:5000" });

      await transport.execute({
        field: "createUser",
        type: "mutation",
        variables: { input: { name: "Bob" } },
      });

      expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:5000/api/users");
      expect(fetchMock.mock.calls[0][1]?.method).toBe("POST");

      const body = JSON.parse((fetchMock.mock.calls[0][1] as Record<string, unknown>).body as string);
      expect(body).toEqual({ name: "Bob" });
    });

    it("sets Content-Type when Body binding carries a value", async () => {
      const fetchMock = mockFetch({ ok: true });
      const transport = restTransport({ url: "http://localhost:5000" });

      await transport.execute({
        field: "login",
        type: "mutation",
        variables: { input: { username: "u" } },
      });

      const headers = (fetchMock.mock.calls[0][1] as Record<string, unknown>).headers as Record<string, string>;
      expect(headers["Content-Type"]).toBe("application/json");
    });
  });

  describe("v4.10.185 C-34 subDomain metadata validation", () => {
    it("rejects non-string subDomain and subDomainRoutePrefix before fetch", async () => {
      const fetchMock = mockFetch({ ok: true });
      const transport = restTransport({
        url: "http://localhost:5000",
        restOperations: {
          badSub: {
            method: "GET",
            route: "/probe",
            moduleKey: "M",
            moduleDefaultPrefix: "m",
            subDomain: 123 as unknown as string,
            bindings: [],
          },
          badPrefix: {
            method: "GET",
            route: "/probe",
            moduleKey: "M",
            moduleDefaultPrefix: "m",
            subDomain: "StoreInfo",
            subDomainRoutePrefix: {} as unknown as string,
            bindings: [],
          },
        },
      });

      await expect(transport.execute({ field: "badSub", type: "query" }))
        .rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
      await expect(transport.execute({ field: "badPrefix", type: "query" }))
        .rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe("urlMap", () => {
    it("uses urlMap as explicit escape when meta absent", async () => {
      const fetchMock = mockFetch({ ok: true });
      const transport = restTransport({
        url: "http://localhost:5000",
        urlMap: { getUsers: "/api/v2/merchant/users" },
      });

      await transport.execute({ field: "getUsers", type: "query" });

      const url = fetchMock.mock.calls[0][0] as string;
      expect(url).toBe("http://localhost:5000/api/v2/merchant/users");
    });

    it("fails loud instead of falling back to pathPrefix/{field} convention", async () => {
      const fetchMock = mockFetch({ ok: true });
      const transport = restTransport({
        url: "http://localhost:5000",
        urlMap: { otherField: "/custom/path" },
      });

      await expect(
        transport.execute({ field: "getUsers", type: "query" }),
      ).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe("custom pathPrefix", () => {
    it("uses custom pathPrefix", async () => {
      const fetchMock = mockFetch({ ok: true });
      const transport = restTransport({
        url: "http://localhost:5000",
        pathPrefix: "/rest",
      });

      await transport.execute({ field: "ping", type: "query" });

      const url = fetchMock.mock.calls[0][0] as string;
      expect(url).toBe("http://localhost:5000/rest/ping");
    });
  });

  describe("HTTP status handling (inherited from BaseHttpTransport)", () => {
    it("throws AUTH_EXPIRED on 401", async () => {
      vi.mocked(fetch).mockResolvedValueOnce({
        ok: false, status: 401,
        text: () => Promise.resolve("{}"),
        json: () => Promise.resolve({}),
        headers: new Headers(),
      } as Response);
      const transport = restTransport({ url: "http://localhost:5000" });

      await expect(
        transport.execute({ field: "me", type: "query" }),
      ).rejects.toMatchObject({ code: "AUTH_EXPIRED" });
    });

    it("returns data on success", async () => {
      mockFetch({ id: 1, name: "Alice" });
      const transport = restTransport({ url: "http://localhost:5000" });

      const result = await transport.execute<{ id: number; name: string }>({
        field: "getUser",
        type: "query",
        variables: { id: 1 },
      });

      expect(result).toEqual({ id: 1, name: "Alice" });
    });
  });

  describe("uploadFile", () => {
    it("sends multipart/form-data POST", async () => {
      const fetchMock = mockFetch({ url: "https://cdn.example.com/file.pdf" });
      const transport = restTransport({ url: "http://localhost:5000" });

      const file = new Blob(["test content"], { type: "text/plain" });
      const result = await transport.uploadFile<{ url: string }>(
        "upload",
        file,
        { fieldName: "file", extraFields: { userId: "42" } },
      );

      expect(result.url).toBe("https://cdn.example.com/file.pdf");
      const call = fetchMock.mock.calls[0];
      expect(call[0]).toBe("http://localhost:5000/api/upload");
      expect(call[1]?.method).toBe("POST");
      expect(call[1]?.body).toBeInstanceOf(FormData);
      expect((call[1] as RequestInit).credentials).toBe("include");
    });
  });

  describe("V1.0.8 RPC events (header side channel)", () => {
    // 无 @types/node：提供最小 Buffer 类型（运行时为全局 Buffer，Node ≥18 支持 base64url）
    const encode = (env: unknown): string =>
      Buffer.from(JSON.stringify(env), "utf-8").toString("base64url");

    // 带真实 Headers 的 mock fetch（execute() 路径走 response.text()）
    function mockFetchWithHeaders(body: unknown, headers: Headers, status = 200) {
      return vi.mocked(fetch).mockResolvedValueOnce({
        ok: status >= 200 && status < 300,
        status,
        text: () => Promise.resolve(JSON.stringify(body)),
        json: () => Promise.resolve(body),
        headers,
      } as Response);
    }

    it("提取：X-TKWF-Events 头解码后 onResponse 收到事件数组，data 原样透传", async () => {
      const event = {
        name: "OrderCreated",
        type: "T.Events.OrderCreatedEvent",
        data: { orderId: 1 },
        timestamp: "2026-08-26T12:00:00Z",
      };
      const headers = new Headers({ "X-TKWF-Events": encode({ events: [event] }) });
      mockFetchWithHeaders({ items: [{ id: 1 }] }, headers);

      let received: { events?: unknown; data?: unknown } | undefined;
      const transport = restTransport({
        url: "http://localhost:5000",
        onResponse: (res) => { received = res; },
      });

      const data = await transport.execute({ field: "users", type: "query" });

      expect(data).toEqual({ items: [{ id: 1 }] });
      expect(received?.events).toEqual([event]);
    });

    it("无头：无 X-TKWF-Events 时 events === undefined", async () => {
      mockFetchWithHeaders({ ok: true }, new Headers());

      let received: { events?: unknown } | undefined;
      const transport = restTransport({
        url: "http://localhost:5000",
        onResponse: (res) => { received = res; },
      });

      await transport.execute({ field: "ping", type: "query" });

      expect(received?.events).toBeUndefined();
    });

    it("截断标记：X-TKWF-Events-Truncated 时尽力解析失败则丢弃（console.warn），不阻断业务", async () => {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      // 合法 Base64Url，但截断后为不完整 JSON → JSON.parse 失败 → [] → events undefined
      const partial = Buffer.from('{"events":[{"name":"OrderCreated"', "utf-8").toString("base64url");
      const headers = new Headers({
        "X-TKWF-Events": partial,
        "X-TKWF-Events-Truncated": "true",
      });
      mockFetchWithHeaders({ items: [{ id: 1 }] }, headers);

      let received: { events?: unknown; data?: unknown } | undefined;
      const transport = restTransport({
        url: "http://localhost:5000",
        onResponse: (res) => { received = res; },
      });

      // 不得抛错——事件尽力而为，业务结果仍正常返回
      const data = await transport.execute({ field: "users", type: "query" });

      expect(warnSpy).toHaveBeenCalled();
      expect(received?.events).toBeUndefined();
      expect(data).toEqual({ items: [{ id: 1 }] });
    });

    it("非法 Base64Url：解码失败丢弃，不阻断业务", async () => {
      const headers = new Headers({ "X-TKWF-Events": "!!!not-base64!!!" });
      mockFetchWithHeaders({ ok: true }, headers);

      let received: { events?: unknown; data?: unknown } | undefined;
      const transport = restTransport({
        url: "http://localhost:5000",
        onResponse: (res) => { received = res; },
      });

      const data = await transport.execute({ field: "ping", type: "query" });

      expect(received?.events).toBeUndefined();
      expect(data).toEqual({ ok: true });
    });

    it("空事件数组：{events:[]} → events === undefined", async () => {
      const headers = new Headers({ "X-TKWF-Events": encode({ events: [] }) });
      mockFetchWithHeaders({ ok: true }, headers);

      let received: { events?: unknown } | undefined;
      const transport = restTransport({
        url: "http://localhost:5000",
        onResponse: (res) => { received = res; },
      });

      await transport.execute({ field: "ping", type: "query" });

      expect(received?.events).toBeUndefined();
    });

    it("中文 UTF-8 事件名 round-trip：解码后事件不损坏", async () => {
      const event = {
        name: "订单创建",
        type: "T.Events.OrderCreatedEvent",
        data: { 订单: "abc" },
        timestamp: "2026-08-26T12:00:00Z",
      };
      const headers = new Headers({ "X-TKWF-Events": encode({ events: [event] }) });
      mockFetchWithHeaders({ ok: true }, headers);

      let received: { events?: unknown } | undefined;
      const transport = restTransport({
        url: "http://localhost:5000",
        onResponse: (res) => { received = res; },
      });

      await transport.execute({ field: "ping", type: "query" });

      expect(received?.events).toEqual([event]);
    });

    it("uploadFile 路径：响应头同样提取并派发事件（Oracle S2）", async () => {
      const event = {
        name: "FileUploaded",
        type: "T.Events.FileUploadedEvent",
        data: { url: "x" },
        timestamp: "2026-08-26T12:00:00Z",
      };
      const headers = new Headers({ "X-TKWF-Events": encode({ events: [event] }) });
      vi.mocked(fetch).mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: () => Promise.resolve(JSON.stringify({ url: "x" })),
        json: () => Promise.resolve({ url: "x" }),
        headers,
      } as Response);

      let received: { events?: unknown; data?: unknown } | undefined;
      const transport = restTransport({
        url: "http://localhost:5000",
        onResponse: (res) => { received = res; },
      });

      const result = await transport.uploadFile<{ url: string }>(
        "merchant/upload",
        new Blob(["x"]),
      );

      expect(result.url).toBe("x");
      expect(received?.events).toEqual([event]);
    });
  });

  describe("V1.0.12 external IdP login (JWT session)", () => {
    const loginResult = {
      accessToken: "at-123",
      refreshToken: "rt-456",
      tokenType: "Bearer",
      expiresIn: 3600,
    };
    // V1.11.2 (BD-001): AuthCenter 现行 TokenResponse wire（单一 snake_case）
    const loginWire = {
      access_token: "at-123",
      refresh_token: "rt-456",
      token_type: "Bearer",
      expires_in: 3600,
    };

    it("loginByExternal success: default path + POST + parameters body + snake wire normalized to camelCase 4 fields", async () => {
      const fetchMock = mockFetch(loginWire);
      const transport = restTransport({ url: "http://localhost:5000" });

      const result = await transport.loginByExternal({
        channelType: "wechat",
        parameters: { code: "abc123", state: "xyz" },
      });

      const call = fetchMock.mock.calls[0];
      expect(call[0]).toBe("http://localhost:5000/api/auth/login/external/wechat");
      expect(call[1]?.method).toBe("POST");
      const body = JSON.parse((call[1] as Record<string, unknown>).body as string);
      expect(body).toEqual({ code: "abc123", state: "xyz" });
      expect(result).toEqual(loginResult);
    });

    it("v4.10.185 C-33: capability API writes callOptions into RequestContext", async () => {
      mockFetch(loginResult);
      let seen: { timeoutMs?: number; tenantId?: unknown; idempotencyKey?: string; signal?: AbortSignal } | undefined;
      const transport = restTransport({
        url: "http://localhost:5000",
        onRequest: (req) => { seen = req; },
      });
      const ac = new AbortController();

      await transport.loginByExternal({
        channelType: "wechat",
        parameters: { code: "abc" },
        callOptions: {
          signal: ac.signal, timeoutMs: 1234, tenantId: "tenant-1", idempotencyKey: "idem-1",
        },
      });

      expect(seen?.timeoutMs).toBe(1234);
      expect(seen?.tenantId).toBe("tenant-1");
      expect(seen?.idempotencyKey).toBe("idem-1");
      expect(seen?.signal).toBeDefined();
    });

    it("v4.10.185 C-33: capability API passes caller signal when timeoutMs is absent", async () => {
      mockFetch(loginResult);
      let seenSignal: AbortSignal | undefined;
      const transport = restTransport({
        url: "http://localhost:5000",
        onRequest: (req) => { seenSignal = req.signal; },
      });
      const ac = new AbortController();

      await transport.loginByExternal({
        channelType: "wechat",
        parameters: { code: "abc" },
        callOptions: { signal: ac.signal },
      });

      expect(seenSignal).toBe(ac.signal);
    });

    it("v4.10.185 C-33: remaining capability APIs forward callOptions", async () => {
      const seen: Array<{ timeoutMs?: number; tenantId?: unknown; idempotencyKey?: string }> = [];
      const transport = restTransport({
        url: "http://localhost:5000",
        onRequest: (req) => {
          seen.push({
            timeoutMs: req.timeoutMs,
            tenantId: req.tenantId,
            idempotencyKey: req.idempotencyKey,
          });
        },
      });
      const callOptions = { timeoutMs: 100, tenantId: "t-cap", idempotencyKey: "k-cap" };

      mockFetch(loginResult);
      await transport.refreshToken({ refreshToken: "rt-1", callOptions });
      mockFetch(loginResult);
      await transport.loginByTicket({ ticket: "t-1", callOptions });
      mockFetch({ provider: "p", channelType: "c", channelId: "i", externalUserId: "u" });
      await transport.redeemTicket({ ticket: "t-1", callOptions });
      mockFetch(loginResult);
      await transport.exchangeTicket({
        ticket: "t-1", codeVerifier: "v", appId: "a", callOptions,
      });

      expect(seen).toHaveLength(4);
      for (const entry of seen) {
        expect(entry).toEqual({
          timeoutMs: 100, tenantId: "t-cap", idempotencyKey: "k-cap",
        });
      }
    });

    it("loginByExternal: {channelType} template replaced via encodeURIComponent", async () => {
      const fetchMock = mockFetch(loginResult);
      const transport = restTransport({ url: "http://localhost:5000" });

      await transport.loginByExternal({
        channelType: "wechat oauth/x",
        parameters: { code: "abc123" },
      });

      const url = fetchMock.mock.calls[0][0] as string;
      expect(url).toBe("http://localhost:5000/api/auth/login/external/wechat%20oauth%2Fx");
      expect(url).toContain("wechat%20oauth%2Fx");
    });

    it("loginByExternal guards: empty/whitespace channelType or missing code → INVALID_ARGUMENT, fetch not called", async () => {
      const transport = restTransport({ url: "http://localhost:5000" });

      await expect(
        transport.loginByExternal({ channelType: "", parameters: { code: "abc" } }),
      ).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
      await expect(
        transport.loginByExternal({ channelType: "   ", parameters: { code: "abc" } }),
      ).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
      await expect(
        transport.loginByExternal({ channelType: "wechat", parameters: {} }),
      ).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });

      expect(fetch).not.toHaveBeenCalled();
    });

    it("refreshToken success: POST default path + snake_case {refresh_token} body + snake wire normalized to 4 fields", async () => {
      const fetchMock = mockFetch(loginWire);
      const transport = restTransport({ url: "http://localhost:5000" });

      const result = await transport.refreshToken({ refreshToken: "rt-456" });

      const call = fetchMock.mock.calls[0];
      expect(call[0]).toBe("http://localhost:5000/api/auth/refresh");
      expect(call[1]?.method).toBe("POST");
      const body = JSON.parse((call[1] as Record<string, unknown>).body as string);
      expect(body).toEqual({ refresh_token: "rt-456" });
      // 单一 snake_case 键（不双发 camelCase 别名——AuthCenter「唯一 wire 契约」）
      expect(Object.keys(body)).toEqual(["refresh_token"]);
      expect(result).toEqual(loginResult);
    });

    it("TokenResponse 归一：snake_case 缺失 access_token → 不抛错，accessToken undefined（由领域层 refreshJwt/loginByExternal 守卫拒绝）", async () => {
      mockFetch({ refresh_token: "rt-2", token_type: "Bearer", expires_in: 60 });
      const transport = restTransport({ url: "http://localhost:5000" });

      const result = await transport.refreshToken({ refreshToken: "rt-old" });

      expect(result.accessToken).toBeUndefined();
      expect(result.refreshToken).toBe("rt-2");
    });

    it("TokenResponse 归一：非对象响应体（null）→ 不抛错，四字段 undefined（形状归一）", async () => {
      mockFetch(null);
      const transport = restTransport({ url: "http://localhost:5000" });

      const result = await transport.refreshToken({ refreshToken: "rt-old" });

      expect(result).toEqual({
        accessToken: undefined,
        refreshToken: undefined,
        tokenType: undefined,
        expiresIn: undefined,
      });
    });

    it("TokenResponse 归一：旧版 camelCase 响应兜底仍可解析（补丁兼容过渡）", async () => {
      mockFetch(loginResult);
      const transport = restTransport({ url: "http://localhost:5000" });

      const result = await transport.refreshToken({ refreshToken: "rt-456" });

      expect(result).toEqual(loginResult);
    });

    it("loginByExternal ticket 通道正路径：参数带 ticket（无 code）→ 守卫通过（Oracle M2）", async () => {
      const fetchMock = mockFetch(loginResult);
      const transport = restTransport({ url: "http://localhost:5000" });

      const result = await transport.loginByExternal({
        channelType: "ticket",
        parameters: { ticket: "t-1", channel_id: "wx" },
      });

      const call = fetchMock.mock.calls[0];
      expect(call[0]).toBe("http://localhost:5000/api/auth/login/external/ticket");
      expect(JSON.parse((call[1] as Record<string, unknown>).body as string)).toEqual({
        ticket: "t-1",
        channel_id: "wx",
      });
      expect(result).toEqual(loginResult);
    });

    it("refreshToken 500 → SERVER_ERROR 透传（不归一为 JWT_SESSION_INVALID——Oracle M4 瞬态保留会话）", async () => {
      const fetchMock = mockFetch({ message: "boom" }, 500);
      // 禁用重试（SERVER_ERROR 默认可重试；此处验证单一 500 归一层，避免重试命中空 mock fallback）
      const transport = restTransport({
        url: "http://localhost:5000",
        retry: { maxAttempts: 1, baseDelaySeconds: 0, maxDelaySeconds: 0, jitter: false, retryOn: [] },
      });

      await expect(
        transport.refreshToken({ refreshToken: "rt-456" }),
      ).rejects.toMatchObject({ code: "SERVER_ERROR" });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("Bearer 注入：execute 携带 bearerToken → Authorization 头存在（S1）", async () => {
      const fetchMock = mockFetch({ items: [] });
      const transport = restTransport({ url: "http://localhost:5000" });

      await transport.execute({
        field: "users",
        type: "query",
        sessionKey: undefined,
        bearerToken: "tk-bearer",
      });

      const headers = (fetchMock.mock.calls[0][1] as Record<string, unknown>).headers as Record<string, string>;
      expect(headers["Authorization"]).toBe("Bearer tk-bearer");
      expect(headers["X-Session-Key"]).toBeUndefined();
    });

    it("Bearer 注入：uploadFile 尾参 bearerToken → Authorization 头存在（S1）", async () => {
      const fetchMock = mockFetch({ uploaded: true });
      const transport = restTransport({ url: "http://localhost:5000" });

      await transport.uploadFile(
        "merchant/upload",
        new Blob(["x"], { type: "text/plain" }),
        { fieldName: "file", bearerToken: "tk-bearer" },
      );

      const headers = (fetchMock.mock.calls[0][1] as Record<string, unknown>).headers as Record<string, string>;
      expect(headers["Authorization"]).toBe("Bearer tk-bearer");
    });
  });

  describe("429 retryAfter（V1.1.0/P1-3 闭环）", () => {
    it("body retryAfterSeconds（number）→ err.retryAfterSeconds 挂载，code 恒 RATE_LIMITED", async () => {
      mockFetch({ error: "rate_limited", retryAfterSeconds: 60 }, 429);
      const transport = restTransport({
        url: "http://localhost:5000",
        retry: { maxAttempts: 1, baseDelaySeconds: 0, maxDelaySeconds: 0, jitter: false, retryOn: [] },
      });

      await expect(
        transport.execute({ field: "auth/sms/send-code", type: "mutation", variables: { mobile: "13800138000", chaptcha: "a:b" } }),
      ).rejects.toMatchObject({ code: "RATE_LIMITED", retryAfterSeconds: 60 });
    });

    it("body retryAfterSeconds（字符串数字）→ 数值化挂载", async () => {
      mockFetch({ error: "rate_limited", retryAfterSeconds: "30" }, 429);
      const transport = restTransport({
        url: "http://localhost:5000",
        retry: { maxAttempts: 1, baseDelaySeconds: 0, maxDelaySeconds: 0, jitter: false, retryOn: [] },
      });

      await expect(
        transport.execute({ field: "auth/sms/send-code", type: "mutation" }),
      ).rejects.toMatchObject({ code: "RATE_LIMITED", retryAfterSeconds: 30 });
    });

    it("Retry-After 头（秒）→ 挂载（平台端点形态）", async () => {
      mockFetch({}, 429, new Headers({ "Retry-After": "45" }));
      const transport = restTransport({
        url: "http://localhost:5000",
        retry: { maxAttempts: 1, baseDelaySeconds: 0, maxDelaySeconds: 0, jitter: false, retryOn: [] },
      });

      await expect(
        transport.execute({ field: "refresh", type: "mutation" }),
      ).rejects.toMatchObject({ code: "RATE_LIMITED", retryAfterSeconds: 45 });
    });

    it("Retry-After 头（HTTP-date）→ 按时钟差计算", async () => {
      const date = new Date(Date.now() + 70000).toUTCString();
      mockFetch({}, 429, new Headers({ "Retry-After": date }));
      const transport = restTransport({
        url: "http://localhost:5000",
        retry: { maxAttempts: 1, baseDelaySeconds: 0, maxDelaySeconds: 0, jitter: false, retryOn: [] },
      });

      const err = await transport.execute({ field: "noopMutation", type: "mutation" }).catch((e) => e);
      expect(err.code).toBe("RATE_LIMITED");
      expect(err.retryAfterSeconds).toBeGreaterThanOrEqual(69);
      expect(err.retryAfterSeconds).toBeLessThanOrEqual(70);
    });

    it("无 body/头 retry 字段 → retryAfterSeconds undefined（code 仍 RATE_LIMITED）", async () => {
      mockFetch({ message: "boom" }, 429);
      const transport = restTransport({
        url: "http://localhost:5000",
        retry: { maxAttempts: 1, baseDelaySeconds: 0, maxDelaySeconds: 0, jitter: false, retryOn: [] },
      });

      await expect(
        transport.execute({ field: "noopMutation", type: "mutation" }),
      ).rejects.toMatchObject({ code: "RATE_LIMITED", retryAfterSeconds: undefined });
    });
  });

  // ── V1.1.0: 票据族三端点（缺口②③④；能力方法 + urlMap）──
  describe("票据族（V1.1.0/P0-1）", () => {
    const loginResult = {
      accessToken: "at1", refreshToken: "rt1", tokenType: "Bearer", expiresIn: 7200,
    };
    const loginWire = {
      access_token: "at1", refresh_token: "rt1", token_type: "Bearer", expires_in: 7200,
    };

    it("loginByTicket：默认 URL /api/auth/login/ticket + body {ticket, channel_id}（snake_case wire）+ snake TokenResponse 归一", async () => {
      const fetchMock = mockFetch(loginWire);
      const transport = restTransport({ url: "http://localhost:5000" });

      const result = await transport.loginByTicket({ ticket: "t-1", channelId: "wechat_event" });

      const call = fetchMock.mock.calls[0];
      expect(call[0]).toBe("http://localhost:5000/api/auth/login/ticket");
      expect(JSON.parse((call[1] as Record<string, unknown>).body as string)).toEqual({
        ticket: "t-1", channel_id: "wechat_event",
      });
      expect(result).toEqual(loginResult);
    });

    it("loginByTicket：urlMap 覆盖 + channelId 缺省不传键（camelCase 旧响应兜底）", async () => {
      const fetchMock = mockFetch(loginResult);
      const transport = restTransport({
        url: "http://localhost:5000",
        urlMap: { loginByTicket: "/m/123/api/auth/sms/../auth/login/ticket" },
      });

      const result = await transport.loginByTicket({ ticket: "t-1" });

      const call = fetchMock.mock.calls[0];
      expect(call[0]).toBe("http://localhost:5000/m/123/api/auth/sms/../auth/login/ticket");
      expect(JSON.parse((call[1] as Record<string, unknown>).body as string)).toEqual({ ticket: "t-1" });
      expect(result).toEqual(loginResult);
    });

    it("loginByTicket 空 ticket → INVALID_ARGUMENT（守卫不送服务端）", async () => {
      const transport = restTransport({ url: "http://localhost:5000" });
      await expect(transport.loginByTicket({ ticket: "  " })).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    });

    it("redeemTicket：默认 URL /api/auth/login/ticket/redeem + body {ticket} → payload 明文透传", async () => {
      const payload = {
        provider: "wechat", channelType: "wechat_event", channelId: "wx1",
        externalUserId: "openid-1", jti: "j1", extensions: { scene: "menu" },
      };
      const fetchMock = mockFetch(payload);
      const transport = restTransport({ url: "http://localhost:5000" });

      const result = await transport.redeemTicket({ ticket: "t-1" });

      const call = fetchMock.mock.calls[0];
      expect(call[0]).toBe("http://localhost:5000/api/auth/login/ticket/redeem");
      expect(JSON.parse((call[1] as Record<string, unknown>).body as string)).toEqual({ ticket: "t-1" });
      expect(result).toEqual(payload);
    });

    it("redeemTicket 400 + errorCode ACCOUNT_FROZEN → 透传（400 非 403，不可按状态码硬判）", async () => {
      mockFetch({ errorCode: "ACCOUNT_FROZEN", detail: "frozen" }, 400);
      const transport = restTransport({
        url: "http://localhost:5000",
        retry: { maxAttempts: 1, baseDelaySeconds: 0, maxDelaySeconds: 0, jitter: false, retryOn: [] },
      });

      await expect(transport.redeemTicket({ ticket: "t-1" })).rejects.toMatchObject({ code: "ACCOUNT_FROZEN" });
    });

    it("exchangeTicket：默认 URL /api/auth/ticket/exchange + body snake_case {ticket, code_verifier, app_id, state} + snake TokenResponse 归一", async () => {
      const fetchMock = mockFetch(loginWire);
      const transport = restTransport({ url: "http://localhost:5000" });

      const result = await transport.exchangeTicket({
        ticket: "t-1", codeVerifier: "v-43", appId: "app-1", state: "st-9",
      });

      const call = fetchMock.mock.calls[0];
      expect(call[0]).toBe("http://localhost:5000/api/auth/ticket/exchange");
      expect(JSON.parse((call[1] as Record<string, unknown>).body as string)).toEqual({
        ticket: "t-1", code_verifier: "v-43", app_id: "app-1", state: "st-9",
      });
      expect(result).toEqual(loginResult);
    });

    it("exchangeTicket：state 缺省不传键；缺 verifier/ticket/appId → INVALID_ARGUMENT", async () => {
      const fetchMock = mockFetch(loginWire);
      const transport = restTransport({ url: "http://localhost:5000" });

      await transport.exchangeTicket({ ticket: "t-1", codeVerifier: "v-43", appId: "app-1" });

      expect(JSON.parse((fetchMock.mock.calls[0][1] as Record<string, unknown>).body as string)).toEqual({
        ticket: "t-1", code_verifier: "v-43", app_id: "app-1",
      });

      await expect(transport.exchangeTicket({ ticket: "t-1", codeVerifier: "", appId: "a" }))
        .rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
      await expect(transport.exchangeTicket({ ticket: "", codeVerifier: "v", appId: "a" }))
        .rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
      await expect(transport.exchangeTicket({ ticket: "t", codeVerifier: "v", appId: "" }))
        .rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
      // 守卫全部在方法层拦截，不送服务端
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  // ── V1.1.0: SmsCode 门禁流 URL 映射（标准 execute + restPathPrefix/urlMap）──
  describe("SmsCode 门禁流 URL 映射（V1.1.0）", () => {
    it("标准 execute：field auth/sms/chaptcha → 默认 POST /api/auth/sms/chaptcha，body {}", async () => {
      const fetchMock = mockFetch({ challengeId: "ch1", payload: "<svg/>", ttlSeconds: 300 });
      const transport = restTransport({ url: "http://localhost:5000" });

      await transport.execute({ field: "auth/sms/chaptcha", type: "mutation", variables: {} });

      const call = fetchMock.mock.calls[0];
      expect(call[0]).toBe("http://localhost:5000/api/auth/sms/chaptcha");
      expect((call[1] as Record<string, unknown>).method).toBe("POST");
      expect((call[1] as Record<string, unknown>).body).toBe("{}");
    });

    it("urlMap 覆盖 DMP 形态：auth/sms/send-code → /m/{mid}/api/auth/sms/send-code（consumers 装配端点）", async () => {
      const fetchMock = mockFetch({ sent: true, retryAfterSeconds: 60 });
      const transport = restTransport({
        url: "http://localhost:5000",
        urlMap: { "auth/sms/send-code": "/m/123/api/auth/sms/send-code" },
      });

      await transport.execute({
        field: "auth/sms/send-code", type: "mutation",
        variables: { mobile: "13800138000", chaptcha: "ch1:Ab3" },
      });

      const call = fetchMock.mock.calls[0];
      expect(call[0]).toBe("http://localhost:5000/m/123/api/auth/sms/send-code");
      expect((call[1] as Record<string, unknown>).body).toBe(
        JSON.stringify({ mobile: "13800138000", chaptcha: "ch1:Ab3" }),
      );
    });
  });

  // ── v4.10.173: CallOptions on REST channel (shared executeHttp) ──
  describe("CallOptions (v4.10.173)", () => {
    it("rejects invalid timeoutMs before fetch with INVALID_ARGUMENT", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      const transport = restTransport({ url: "http://localhost:5000" });
      await expect(transport.execute({
        field: "users", type: "query", timeoutMs: 0,
      })).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
      await expect(transport.execute({
        field: "users", type: "query", timeoutMs: Number.NaN,
      })).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("call-level tenantId overrides provider/static and null suppresses", async () => {
      const fetchMock = mockFetch({ ok: true });
      const transport = restTransport({
        url: "http://localhost:5000",
        tenantId: "host-tenant",
        tenantIdProvider: () => "provider-tenant",
      });
      await transport.execute({ field: "users", type: "query", tenantId: " call-tenant " });
      let headers = (fetchMock.mock.calls[0][1] as RequestInit).headers as Record<string, string>;
      expect(headers["X-Tenant-Id"]).toBe("call-tenant");

      mockFetch({ ok: true });
      await transport.execute({ field: "users", type: "query", tenantId: null });
      headers = (fetchMock.mock.calls[1][1] as RequestInit).headers as Record<string, string>;
      expect(headers["X-Tenant-Id"]).toBeUndefined();
    });

    it("call timeout aborts REST fetch and maps TIMEOUT", async () => {
      const abortError = Object.assign(new Error("aborted"), { name: "AbortError" });
      vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
        return new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          if (signal?.aborted) {
            reject(abortError);
            return;
          }
          signal?.addEventListener("abort", () => reject(abortError), { once: true });
        });
      });
      const transport = restTransport({ url: "http://localhost:5000" });
      await expect(transport.execute({
        field: "users", type: "query", timeoutMs: 20,
      })).rejects.toMatchObject({ code: "TIMEOUT" });
    });
  });

  describe("v4.10.188 C-1: fixtureVersion + prefix diagnostics + upload CallOptions", () => {
    it("shared REST fixture is fixtureVersion 3", () => {
      expect(REST_FIXTURE.fixtureVersion).toBe(3);
      expect(REST_FIXTURE.cases.length).toBeGreaterThan(30);
    });

    for (const vector of REST_FIXTURE.prefixDiagnostics.cases) {
      it("prefixDiagnostics: " + vector.name, () => {
        const subset: Record<string, TkwfRestOperationMeta> = {};
        for (const field of vector.fields) subset[field] = REST_FIXTURE.operations[field];
        const drifts = diffRestRouting(
          REST_FIXTURE.prefixDiagnostics.manifest as never,
          vector.diagnosticPrefix ?? vector.pathPrefix,
          vector.restModulePrefixes ?? undefined,
          subset,
        );
        expect(drifts).toEqual(vector.expectDrifts);
      });
    }

    it("restDiagnosticPrefix separates logical prefix from deployment pathPrefix", async () => {
      const manifest = REST_FIXTURE.prefixDiagnostics.manifest;
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.mocked(fetch)
        .mockResolvedValueOnce({
          ok: true, status: 200,
          json: () => Promise.resolve(manifest),
          text: () => Promise.resolve(JSON.stringify(manifest)),
          headers: new Headers(),
        } as Response)
        .mockResolvedValueOnce({
          ok: true, status: 200,
          json: () => Promise.resolve({ ok: true }),
          text: () => Promise.resolve('{"ok":true}'),
          headers: new Headers(),
        } as Response);
      const transport = new RestTransport({
        url: "http://localhost:5000",
        restOperations: REST_FIXTURE.operations,
        pathPrefix: "/m/tenant/api",
        restDiagnosticPrefix: "/api",
        restModulePrefixes: { StoreInfo: "store" },
      });
      await transport.execute({ field: "listStores", type: "query" });
      expect(warnSpy).not.toHaveBeenCalled();
      const fetchMock = vi.mocked(fetch);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls[1][0]).toBe(
        "http://localhost:5000/m/tenant/api/store/store-info/list-stores",
      );
    });

    it("manifest no-drift: first meta call fetches manifest once and continues", async () => {
      const manifest = REST_FIXTURE.prefixDiagnostics.manifest;
      vi.mocked(fetch)
        .mockResolvedValueOnce({
          ok: true, status: 200,
          json: () => Promise.resolve(manifest),
          text: () => Promise.resolve(JSON.stringify(manifest)),
          headers: new Headers(),
        } as Response)
        .mockResolvedValueOnce({
          ok: true, status: 200,
          json: () => Promise.resolve({ ok: true }),
          text: () => Promise.resolve(JSON.stringify({ ok: true })),
          headers: new Headers(),
        } as Response)
        .mockResolvedValueOnce({
          ok: true, status: 200,
          json: () => Promise.resolve({ ok: true }),
          text: () => Promise.resolve(JSON.stringify({ ok: true })),
          headers: new Headers(),
        } as Response);
      const transport = new RestTransport({
        url: "http://localhost:5000",
        restOperations: REST_FIXTURE.operations,
        restModulePrefixes: { StoreInfo: "store" },
      });
      await transport.execute({ field: "listStores", type: "query" });
      await transport.execute({ field: "listStores", type: "query" });
      const fetchMock = vi.mocked(fetch);
      expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:5000/_tk/rest-routing");
      expect((fetchMock.mock.calls[0][1] as RequestInit).credentials).toBe("same-origin");
      expect(fetchMock).toHaveBeenCalledTimes(3); // 1 manifest + 2 business
    });

    it("warn drift logs + callback and still sends business request", async () => {
      const manifest = REST_FIXTURE.prefixDiagnostics.manifest;
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.mocked(fetch)
        .mockResolvedValueOnce({
          ok: true, status: 200,
          json: () => Promise.resolve(manifest),
          text: () => Promise.resolve(JSON.stringify(manifest)),
          headers: new Headers(),
        } as Response)
        .mockResolvedValueOnce({
          ok: true, status: 200,
          json: () => Promise.resolve({ ok: true }),
          text: () => Promise.resolve(JSON.stringify({ ok: true })),
          headers: new Headers(),
        } as Response);
      const seen: Array<{ kind: string; moduleKey: string | null }> = [];
      const transport = new RestTransport({
        url: "http://localhost:5000",
        restOperations: REST_FIXTURE.operations,
        restModulePrefixes: { StoreInfo: "merchant" },
        onRestPrefixDrift: (drifts) => { for (const d of drifts) seen.push({ kind: d.kind, moduleKey: d.moduleKey }); },
      });
      await transport.execute({ field: "listStores", type: "query" });
      expect(warnSpy).toHaveBeenCalled();
      expect(seen).toEqual([{ kind: "modulePrefix", moduleKey: "StoreInfo" }]);
      expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
    });

    it("strict drift throws INVALID_ARGUMENT before business request", async () => {
      const manifest = REST_FIXTURE.prefixDiagnostics.manifest;
      vi.mocked(fetch).mockResolvedValueOnce({
        ok: true, status: 200,
        json: () => Promise.resolve(manifest),
        text: () => Promise.resolve(JSON.stringify(manifest)),
        headers: new Headers(),
      } as Response);
      const transport = new RestTransport({
        url: "http://localhost:5000",
        restOperations: REST_FIXTURE.operations,
        pathPrefix: "/v2",
        restPrefixDiagnostics: "strict",
      });
      await expect(transport.execute({ field: "users", type: "query" }))
        .rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
      expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1); // manifest only
    });

    it("manifest unavailable: warn fails open silently, strict throws", async () => {
      const unavailableWarn = new RestTransport({
        url: "http://localhost:5000",
        restOperations: REST_FIXTURE.operations,
        restPrefixDiagnostics: "warn",
      });
      vi.mocked(fetch)
        .mockResolvedValueOnce({ ok: false, status: 404, json: () => Promise.resolve({}), text: () => Promise.resolve(""), headers: new Headers() } as Response)
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ ok: true }), text: () => Promise.resolve('{"ok":true}'), headers: new Headers() } as Response);
      await expect(unavailableWarn.execute({ field: "users", type: "query" })).resolves.toEqual({ ok: true });

      const unavailableStrict = new RestTransport({
        url: "http://localhost:5000",
        restOperations: REST_FIXTURE.operations,
        restPrefixDiagnostics: "strict",
      });
      vi.mocked(fetch).mockReset();
      vi.mocked(fetch).mockResolvedValueOnce({ ok: false, status: 404, json: () => Promise.resolve({}), text: () => Promise.resolve(""), headers: new Headers() } as Response);
      await expect(unavailableStrict.execute({ field: "users", type: "query" }))
        .rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    });

    it("uploadFile unified CallOptions: timeout/cancel/tenant/sign flow through BaseHttpTransport", async () => {
      vi.mocked(fetch).mockReset();
      const fetchMock = mockFetch({ uploaded: true });
      const transport = restTransport({
        url: "http://localhost:5000",
        tenantId: "host-tenant",
        signHandler: ({ headers }) => ({ "X-Sign": (headers["X-Tenant-Id"] ?? "") + "|ok" }),
      });
      const result = await transport.uploadFile<{ uploaded: boolean }>(
        "merchant/upload",
        new Blob(["x"]),
        {
          fieldName: "file",
          extraFields: { a: "1" },
          callOptions: { timeoutMs: 5000, tenantId: "call-tenant", idempotencyKey: "idem-1" },
        },
      );
      expect(result).toEqual({ uploaded: true });
      const init = fetchMock.mock.calls[0][1] as RequestInit;
      const headers = init.headers as Record<string, string>;
      expect(headers["X-Tenant-Id"]).toBe("call-tenant");
      expect(headers["X-Sign"]).toBe("call-tenant|ok");
      expect(init.credentials).toBe("include");
      expect(init.body).toBeInstanceOf(FormData);

      const ac = new AbortController();
      ac.abort();
      vi.mocked(fetch).mockClear();
      await expect(transport.uploadFile("merchant/upload", new Blob(["x"]), { callOptions: { signal: ac.signal } }))
        .rejects.toMatchObject({ code: "CANCELLED" });
      expect(vi.mocked(fetch)).not.toHaveBeenCalled();
    });

    it("uploadFile timeoutMs aborts in-flight upload with TIMEOUT", async () => {
      vi.mocked(fetch).mockReset();
      vi.mocked(fetch).mockImplementationOnce((_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          const abort = () => reject(new DOMException("aborted", "AbortError"));
          if (signal?.aborted) abort();
          else signal?.addEventListener("abort", abort, { once: true });
        }) as Promise<Response>);
      const transport = restTransport({ url: "http://localhost:5000" });
      await expect(
        transport.uploadFile("merchant/upload", new Blob(["x"]), { callOptions: { timeoutMs: 20 } }),
      ).rejects.toMatchObject({ code: "TIMEOUT" });
    });

    it("execute keeps credentials same-origin by default", async () => {
      const fetchMock = mockFetch({ ok: true });
      const transport = restTransport({ url: "http://localhost:5000" });
      await transport.execute({ field: "ping", type: "query" });
      expect((fetchMock.mock.calls[0][1] as RequestInit).credentials).toBe("same-origin");
    });
  });
});
