import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  DomainClientError,
  toErrorCode,
} from "./domain-client-error";
import { DomainClientUser } from "./domain-client-user";
import { DomainHostClient } from "./domain-host-client";
import { Tkwf } from "./tkwf";
import { GraphQLTransport } from "./transport";
import { RestTransport } from "./rest-transport";
import type { Transport } from "./transport";

function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; },
    clear: () => data.clear(),
    getItem: (key: string) => data.get(key) ?? null,
    key: (index: number) => Array.from(data.keys())[index] ?? null,
    removeItem: (key: string) => { data.delete(key); },
    setItem: (key: string, value: string) => { data.set(key, value); },
  };
}

function mockFetchBody(body: unknown, status = 200) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return vi.mocked(fetch).mockResolvedValueOnce({
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(),
    text: () => Promise.resolve(text),
    json: () => Promise.resolve(typeof body === "string" ? {} : body),
  } as Response);
}

describe("S2a runtime fixes (v4.10.169 / ADR152)", () => {
  beforeEach(() => {
    vi.spyOn(globalThis, "fetch").mockImplementation(
      () => Promise.resolve(new Response()),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    Tkwf.reset();
  });

  describe("G1+M1 401 generic errorCode passthrough", () => {
    it("401 body errorCode 任意值透传（INVALID_CREDENTIALS / 开放业务码），缺失才兜底 AUTH_EXPIRED", () => {
      expect(toErrorCode(401, undefined, JSON.stringify({ errorCode: "INVALID_CREDENTIALS" })))
        .toBe("INVALID_CREDENTIALS");
      expect(toErrorCode(401, undefined, JSON.stringify({ errorCode: "TICKET_INVALID" })))
        .toBe("TICKET_INVALID");
      expect(toErrorCode(401, undefined, JSON.stringify({ errorCode: "AUTH_REQUIRED" })))
        .toBe("AUTH_REQUIRED");
      expect(toErrorCode(401)).toBe("AUTH_EXPIRED");
      expect(toErrorCode(401, undefined, "not-json")).toBe("AUTH_EXPIRED");
    });

    it("401 transport carries body errorCode + ProblemDetails meta fields", async () => {
      mockFetchBody({
        errorCode: "AUTH_REQUIRED",
        translationKey: "Error_AuthRequired",
        messageArgs: ["a"],
        traceId: "trace-rest-1",
      }, 401);
      const transport = new RestTransport({
        url: "http://localhost",
        restPrefixDiagnostics: "off",
        retry: { maxAttempts: 1, baseDelaySeconds: 0, maxDelaySeconds: 0, jitter: false, retryOn: [] },
        restOperations: { x: { method: "GET", route: "/x", moduleKey: "", moduleDefaultPrefix: "", bindings: [] } },
      });

      const err = await transport.execute({ field: "x", type: "query" }).catch((e) => e as DomainClientError);
      expect(err).toBeInstanceOf(DomainClientError);
      expect(err.code).toBe("AUTH_REQUIRED");
      expect(err.traceId).toBe("trace-rest-1");
      expect(err.translationKey).toBe("Error_AuthRequired");
      expect(err.messageArgs).toEqual(["a"]);
      expect(err.httpStatus).toBe(401);
    });
  });

  describe("G5 GraphQL error envelope fields", () => {
    it("reads translationKey / messageArgs / traceId from extensions", async () => {
      mockFetchBody({
        data: null,
        errors: [{
          message: "无权访问",
          extensions: {
            code: "FORBIDDEN",
            translationKey: "Error_Forbidden",
            messageArgs: ["x", "y"],
            traceId: "trace-gql-1",
          },
        }],
      });
      const transport = new GraphQLTransport({ url: "/graphql", retry: { maxAttempts: 1, baseDelaySeconds: 0, maxDelaySeconds: 0, jitter: false, retryOn: [] } });

      const err = await transport.execute({ field: "x", type: "query" }).catch((e) => e as DomainClientError);
      expect(err.code).toBe("FORBIDDEN");
      expect(err.traceId).toBe("trace-gql-1");
      expect(err.translationKey).toBe("Error_Forbidden");
      expect(err.messageArgs).toEqual(["x", "y"]);
      expect(err.httpStatus).toBe(200);
      expect(err.details).toBeDefined();
    });
  });

  describe("G3+M1 handleError semantics", () => {
    function loginUser(storage: Storage, transport: Transport): DomainClientUser {
      const user = new DomainClientUser({ transport, storage, storageKey: "k" });
      user.sessionKey = "sess-1";
      user.isAuthenticated = true;
      storage.setItem("k", JSON.stringify({ sessionKey: "sess-1" }));
      return user;
    }

    it("AUTH_REQUIRED/AUTH_EXPIRED clears sessionKey session + storage; onAuthRequired once (idempotent)", () => {
      const storage = createMemoryStorage();
      const transport = { execute: vi.fn(), executeRawGraphQL: vi.fn() } as unknown as Transport;
      const user = loginUser(storage, transport);
      const onAuthRequired = vi.fn();
      user.onAuthRequired = onAuthRequired;

      user.handleError(new DomainClientError("expired", "AUTH_REQUIRED"));
      user.handleError(new DomainClientError("expired", "AUTH_EXPIRED"));

      expect(user.sessionKey).toBeNull();
      expect(user.isAuthenticated).toBe(false);
      expect(storage.getItem("k")).toBeNull();
      expect(onAuthRequired).toHaveBeenCalledTimes(1);
    });

    it("external JWT session keeps refreshToken on AUTH_REQUIRED", () => {
      const storage = createMemoryStorage();
      storage.setItem("k", JSON.stringify({
        externalSession: { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 60000 },
      }));
      const transport = { execute: vi.fn(), executeRawGraphQL: vi.fn() } as unknown as Transport;
      const user = new DomainClientUser({ transport, storage, storageKey: "k" });
      expect(user.restore()).toBe(true);
      const onAuthRequired = vi.fn();
      user.onAuthRequired = onAuthRequired;

      user.handleError(new DomainClientError("expired", "AUTH_REQUIRED"));

      expect(user.externalSession?.refreshToken).toBe("r");
      expect(onAuthRequired).toHaveBeenCalledTimes(1);
    });

    it("AUTH_FAILED / INVALID_CREDENTIALS → onAuthFailed (not onAuthRequired)", () => {
      const storage = createMemoryStorage();
      const transport = { execute: vi.fn(), executeRawGraphQL: vi.fn() } as unknown as Transport;
      const user = new DomainClientUser({ transport, storage, storageKey: "k" });
      const onAuthFailed = vi.fn();
      const onAuthRequired = vi.fn();
      const onServiceError = vi.fn();
      user.onAuthFailed = onAuthFailed;
      user.onAuthRequired = onAuthRequired;
      user.onServiceError = onServiceError;

      user.handleError(new DomainClientError("bad", "AUTH_FAILED"));
      user.handleError(new DomainClientError("invalid", "INVALID_CREDENTIALS"));

      expect(onAuthFailed).toHaveBeenCalledTimes(2);
      expect(onAuthRequired).not.toHaveBeenCalled();
      expect(onServiceError).not.toHaveBeenCalled();
    });
  });

  describe("M3 facade event handlers", () => {
    it("Tkwf.configure onAuthRequired/onAuthFailed/onServiceError wired to created users", () => {
      const storage = createMemoryStorage();
      const transport: Transport = {
        execute: vi.fn().mockResolvedValue({}),
        executeRawGraphQL: vi.fn(),
      };
      const onAuthRequired = vi.fn();
      const onAuthFailed = vi.fn();
      const onServiceError = vi.fn();
      Tkwf.configure("default", {
        transport,
        storage,
        onAuthRequired,
        onAuthFailed,
        onServiceError,
      });
      const guest = Tkwf.Guest;
      guest.handleError(new DomainClientError("expired", "AUTH_REQUIRED"));
      guest.handleError(new DomainClientError("bad", "AUTH_FAILED"));
      guest.handleError(new DomainClientError("oops", "DOMAIN_ERROR"));

      expect(onAuthRequired).toHaveBeenCalledTimes(1);
      expect(onAuthFailed).toHaveBeenCalledTimes(1);
      expect(onServiceError).toHaveBeenCalledTimes(1);
    });
  });

  describe("G4 storageKey decoupled from scenario name", () => {
    it("Tkwf.configure(storageKey) isolates scenario name from persisted key", () => {
      const storage = createMemoryStorage();
      storage.setItem("dmp_merchant_login", JSON.stringify({ sessionKey: "s1", userName: "u" }));
      const transport: Transport = {
        execute: vi.fn().mockResolvedValue({}),
        executeRawGraphQL: vi.fn(),
      };
      Tkwf.configure("default", { transport, storage, storageKey: "dmp_merchant_login" });
      Tkwf.configure("other", { transport, storage });

      expect(Tkwf.GetUser("default").sessionKey).toBe("s1");
      expect(() => Tkwf.GetUser("other")).toThrow(expect.objectContaining({ code: "AUTH_REQUIRED" }));
    });
  });

  describe("G2+L5 transport singleton + heartbeat lifecycle", () => {
    it("GetGuest/GetUser share one host transport; dispose resets it", () => {
      const storage = createMemoryStorage();
      storage.setItem("k", JSON.stringify({ sessionKey: "s" }));
      const host = DomainHostClient.init("k", { endpoint: "/graphql", storage });

      const a = host.GetGuest();
      const b = host.GetUser();
      expect(a.getTransport()).toBe(b.getTransport());
      const first = a.getTransport();

      host.dispose();
      const c = host.GetGuest();
      expect(c.getTransport()).not.toBe(first);
    });

    it("heartbeat starts once per host (multiple GetUser), listeners removed on dispose", async () => {
      vi.useFakeTimers();
      const win = {
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      };
      (globalThis as unknown as { window?: unknown }).window = win;
      (globalThis as unknown as { document?: unknown }).document = {};

      const pingCalls: string[] = [];
      const transport: Transport = {
        execute: vi.fn((op: { field: string }) => {
          if (op.field === "ping") pingCalls.push(op.field);
          return Promise.resolve({ ping: { success: true, isAuthenticated: true, userName: "u", sessionKey: "s" } });
        }),
        executeRawGraphQL: vi.fn(),
      };
      const storage = createMemoryStorage();
      storage.setItem("k", JSON.stringify({ sessionKey: "s" }));
      const onPong = vi.fn();

      try {
        const host = DomainHostClient.init("k", { transport, storage });
        host.onPong(1, onPong);
        host.GetUser();
        host.GetUser();

        await vi.advanceTimersByTimeAsync(60_000);
        expect(pingCalls).toHaveLength(1);
        expect(onPong).toHaveBeenCalledTimes(1);
        // 仅注册一组监听（5 个活动事件）
        expect(win.addEventListener).toHaveBeenCalledTimes(5);

        host.dispose();
        expect(win.removeEventListener).toHaveBeenCalledTimes(5);
        await vi.advanceTimersByTimeAsync(120_000);
        expect(pingCalls).toHaveLength(1);
      } finally {
        delete (globalThis as unknown as { window?: unknown }).window;
        delete (globalThis as unknown as { document?: unknown }).document;
      }
    });
  });

  describe("G14 X-Tenant-Id propagation", () => {
    it("GraphQL transport sends tenantId header; provider overrides; null suppresses", async () => {
      const fetchMock = vi.mocked(fetch);
      const t1 = new GraphQLTransport({ url: "/graphql", tenantId: 42 });
      mockFetchBody({ data: { x: 1 } });
      await t1.execute({ field: "x", type: "query" });
      expect((fetchMock.mock.calls[0][1]!.headers as Record<string, string>)["X-Tenant-Id"]).toBe("42");

      let tenant: number | null = 7;
      const t2 = new GraphQLTransport({ url: "/graphql", tenantId: 42, tenantIdProvider: () => tenant });
      mockFetchBody({ data: { x: 1 } });
      await t2.execute({ field: "x", type: "query" });
      expect((fetchMock.mock.calls[1][1]!.headers as Record<string, string>)["X-Tenant-Id"]).toBe("7");

      tenant = null;
      mockFetchBody({ data: { x: 1 } });
      await t2.execute({ field: "x", type: "query" });
      expect((fetchMock.mock.calls[2][1]!.headers as Record<string, string>)["X-Tenant-Id"]).toBeUndefined();
    });

    it("REST transport + host options propagate X-Tenant-Id", async () => {
      const fetchMock = vi.mocked(fetch);
      const t = new RestTransport({
        url: "http://localhost",
        restPrefixDiagnostics: "off",
        tenantId: "99",
        restOperations: { ping: { method: "GET", route: "/ping", moduleKey: "", moduleDefaultPrefix: "", bindings: [] } },
      });
      mockFetchBody({ ok: true });
      await t.execute({ field: "ping", type: "query" });
      expect((fetchMock.mock.calls[0][1]!.headers as Record<string, string>)["X-Tenant-Id"]).toBe("99");

      const storage = createMemoryStorage();
      const host = DomainHostClient.init("k", { endpoint: "/graphql", storage, tenantId: 5 });
      mockFetchBody({ data: { ping: true } });
      await host.GetGuest().query("ping");
      expect((fetchMock.mock.calls[1][1]!.headers as Record<string, string>)["X-Tenant-Id"]).toBe("5");
    });
  });
});
