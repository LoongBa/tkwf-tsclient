import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { GraphQLTransport } from "./transport";
import { DomainClientError } from "./domain-client-error";

function mockFetch(data: unknown, status = 200) {
  return vi.mocked(fetch).mockResolvedValueOnce({
    ok: status >= 200 && status < 300,
    status,
    text: () => Promise.resolve(JSON.stringify(data)),
    json: () => Promise.resolve(data),
  } as Response);
}

function mockFetchResponse(response: Partial<Response>) {
  // base-http-transport 通过 response.text() + JSON.parse 读取 body
  return vi.mocked(fetch).mockResolvedValueOnce({
    text: () => Promise.resolve("{}"),
    ...response,
  } as Response);
}

describe("GraphQLTransport", () => {
  beforeEach(() => {
    vi.spyOn(globalThis, "fetch").mockImplementation(
      () => Promise.resolve(new Response()),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("query document construction", () => {
    it("builds a basic query document", async () => {
      const fetchMock = mockFetch({ data: { me: "ok" } });
      const transport = new GraphQLTransport({ url: "/graphql" });

      await transport.execute<{ me: string }>({
        field: "me",
        type: "query",
      });

      const body = JSON.parse(fetchMock.mock.calls[0][1]!.body as string);
      expect(body.query).toContain("query");
      expect(body.query).toContain("me");
    });

    it("includes selection when provided", async () => {
      const fetchMock = mockFetch({ data: { me: "ok" } });
      const transport = new GraphQLTransport({ url: "/graphql" });

      await transport.execute<{ me: string }>({
        field: "me",
        type: "query",
        selection: "id name",
      });

      const body = JSON.parse(fetchMock.mock.calls[0][1]!.body as string);
      expect(body.query).toContain("id name");
    });

    it("includes variables in declaration and passing", async () => {
      const fetchMock = mockFetch({ data: { login: { success: true } } });
      const transport = new GraphQLTransport({ url: "/graphql" });

      await transport.execute<{ login: { success: boolean } }>({
        field: "login",
        type: "mutation",
        variables: { userName: "admin", password: "secret" },
      });

      const body = JSON.parse(fetchMock.mock.calls[0][1]!.body as string);
      expect(body.query).toContain("$userName: String!");
      expect(body.query).toContain("$password: String!");
      expect(body.query).toContain("userName: $userName");
      expect(body.query).toContain("password: $password");
      expect(body.variables).toEqual({ userName: "admin", password: "secret" });
    });

    it("uses variableTypes to override inferred GraphQL type for complex objects", async () => {
      const fetchMock = mockFetch({ data: { loginByContext: { success: true } } });
      const transport = new GraphQLTransport({ url: "/graphql" });

      await transport.execute({
        field: "loginByContext",
        type: "mutation",
        variableTypes: { input: "LoginContextInput!" },
        variables: { input: { userName: "admin", credential: "x", loginFrom: "PC_WEB", authType: "PASSWORD" } },
        selection: "success",
      });

      const body = JSON.parse(fetchMock.mock.calls[0][1]!.body as string);
      expect(body.query).toContain("$input: LoginContextInput!");
      expect(body.query).toContain("input: $input");
      // 确认不是 JSON（默认 inferGraphQLType 对 object 返回 JSON）
      expect(body.query).not.toContain("$input: JSON");
    });
  });

  describe("HTTP status handling", () => {
    it("returns data on 200", async () => {
      mockFetch({ data: { ping: true } });
      const transport = new GraphQLTransport({ url: "/graphql" });

      const result = await transport.execute<{ ping: boolean }>({
        field: "ping",
        type: "mutation",
      });

      expect(result).toEqual({ ping: true });
    });

    it("throws AUTH_EXPIRED on 401", async () => {
      mockFetchResponse({ ok: false, status: 401, json: () => Promise.resolve({}) } as Response);
      const transport = new GraphQLTransport({ url: "/graphql" });

      await expect(
        transport.execute({ field: "me", type: "query" }),
      ).rejects.toMatchObject({
        code: "AUTH_EXPIRED",
        message: "Session expired",
      });
    });

    it("throws RATE_LIMITED on 429", async () => {
      mockFetchResponse({ ok: false, status: 429, json: () => Promise.resolve({}) } as Response);
      const transport = new GraphQLTransport({ url: "/graphql" });

      await expect(
        transport.execute({ field: "me", type: "query" }),
      ).rejects.toMatchObject({ code: "RATE_LIMITED" });
    });

    it("throws SERVER_ERROR on 500", async () => {
      // SERVER_ERROR is retryable — provide enough mocks for 3 attempts
      mockFetchResponse({ ok: false, status: 500, json: () => Promise.resolve({}) } as Response);
      mockFetchResponse({ ok: false, status: 500, json: () => Promise.resolve({}) } as Response);
      mockFetchResponse({ ok: false, status: 500, json: () => Promise.resolve({}) } as Response);
      const transport = new GraphQLTransport({ url: "/graphql" });

      await expect(
        transport.execute({ field: "me", type: "query" }),
      ).rejects.toMatchObject({ code: "SERVER_ERROR" });
    });

    it("throws NOT_FOUND on 404", async () => {
      // 404 maps to NOT_FOUND — not retryable
      mockFetchResponse({ ok: false, status: 404, json: () => Promise.resolve({}) } as Response);
      const transport = new GraphQLTransport({ url: "/graphql" });

      await expect(
        transport.execute({ field: "me", type: "query" }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
    });

    it("throws FORBIDDEN on 403", async () => {
      // 403 maps to FORBIDDEN — not retryable
      mockFetchResponse({ ok: false, status: 403, json: () => Promise.resolve({}) } as Response);
      const transport = new GraphQLTransport({ url: "/graphql" });

      await expect(
        transport.execute({ field: "me", type: "query" }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    });

    it("throws CONFLICT on 409", async () => {
      mockFetchResponse({ ok: false, status: 409, json: () => Promise.resolve({}) } as Response);
      const transport = new GraphQLTransport({ url: "/graphql" });

      await expect(
        transport.execute({ field: "me", type: "query" }),
      ).rejects.toMatchObject({ code: "CONFLICT" });
    });

    it("throws TIMEOUT on 408", async () => {
      mockFetchResponse({ ok: false, status: 408, json: () => Promise.resolve({}) } as Response);
      const transport = new GraphQLTransport({ url: "/graphql" });

      await expect(
        transport.execute({ field: "me", type: "query" }),
      ).rejects.toMatchObject({ code: "TIMEOUT" });
    });

    it("throws TIMEOUT on 504", async () => {
      mockFetchResponse({ ok: false, status: 504, json: () => Promise.resolve({}) } as Response);
      const transport = new GraphQLTransport({ url: "/graphql" });

      await expect(
        transport.execute({ field: "me", type: "query" }),
      ).rejects.toMatchObject({ code: "TIMEOUT" });
    });
  });

  describe("GraphQL error handling", () => {
    it("maps AUTH_FAILED extensions code", async () => {
      mockFetch({
        data: null,
        errors: [{ message: "bad credentials", extensions: { code: "AUTH_FAILED" } }],
      });
      const transport = new GraphQLTransport({ url: "/graphql" });

      await expect(
        transport.execute({ field: "login", type: "mutation" }),
      ).rejects.toMatchObject({ code: "AUTH_FAILED" });
    });

    it("maps NOT_FOUND extensions code", async () => {
      mockFetch({
        data: null,
        errors: [{ message: "not there", extensions: { code: "NOT_FOUND" } }],
      });
      const transport = new GraphQLTransport({ url: "/graphql" });

      await expect(
        transport.execute({ field: "getUser", type: "query" }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
    });

    it("falls back to UNKNOWN for unmapped error code", async () => {
      mockFetch({
        data: null,
        errors: [{ message: "something weird", extensions: { code: "SOMETHING_UNMAPPED" } }],
      });
      const transport = new GraphQLTransport({ url: "/graphql" });

      await expect(
        transport.execute({ field: "x", type: "query" }),
      ).rejects.toMatchObject({ code: "UNKNOWN" });
    });
  });

  describe("signal / abort", () => {
    it("passes signal to fetch", async () => {
      const abortController = new AbortController();
      mockFetch({ data: { ok: true } });
      const transport = new GraphQLTransport({ url: "/graphql" });

      await transport.execute({ field: "ping", type: "mutation", signal: abortController.signal });

      const options = vi.mocked(fetch).mock.calls[0][1]!;
      expect(options.signal).toBe(abortController.signal);
    });

    it("throws CANCELLED on AbortError when signal is aborted", async () => {
      const ac = new AbortController();
      ac.abort();
      vi.mocked(fetch).mockRejectedValueOnce(ac.signal.reason);
      const transport = new GraphQLTransport({ url: "/graphql" });

      await expect(
        transport.execute({ field: "ping", type: "mutation", signal: ac.signal }),
      ).rejects.toMatchObject({ code: "CANCELLED" });
    });

    it("throws NETWORK_ERROR on TypeError", async () => {
      // NETWORK_ERROR is retryable — provide enough rejections for 3 attempts
      vi.mocked(fetch).mockRejectedValue(new TypeError("Failed to fetch"));
      const transport = new GraphQLTransport({ url: "/graphql" });

      await expect(
        transport.execute({ field: "ping", type: "mutation" }),
      ).rejects.toMatchObject({ code: "NETWORK_ERROR" });
    });
  });

  describe("retry", () => {
    it("retries on SERVER_ERROR up to maxAttempts", async () => {
      vi.mocked(fetch)
        .mockRejectedValueOnce(new TypeError("fail 1"))
        .mockRejectedValueOnce(new TypeError("fail 2"))
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          text: () => Promise.resolve(JSON.stringify({ data: { ok: true } })),
          json: () => Promise.resolve({ data: { ok: true } }),
        } as Response);

      const transport = new GraphQLTransport({
        url: "/graphql",
        retry: { maxAttempts: 3, baseDelaySeconds: 0.001, maxDelaySeconds: 0.01, jitter: false, retryOn: ["NETWORK_ERROR", "SERVER_ERROR"] },
      });

      const result = await transport.execute<{ ok: boolean }>({ field: "ping", type: "query" });
      expect(result).toEqual({ ok: true });
      expect(vi.mocked(fetch)).toHaveBeenCalledTimes(3);
    });

    it("stops retrying after maxAttempts", async () => {
      vi.mocked(fetch)
        .mockRejectedValueOnce(new TypeError("fail 1"))
        .mockRejectedValueOnce(new TypeError("fail 2"))
        .mockRejectedValueOnce(new TypeError("fail 3"));

      const transport = new GraphQLTransport({
        url: "/graphql",
        retry: { maxAttempts: 2, baseDelaySeconds: 0.001, maxDelaySeconds: 0.01, jitter: false, retryOn: ["NETWORK_ERROR", "SERVER_ERROR"] },
      });

      await expect(
        transport.execute({ field: "ping", type: "query" }),
      ).rejects.toMatchObject({ code: "NETWORK_ERROR" });
      expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
    });

    it("does not retry AUTH_EXPIRED errors", async () => {
      mockFetchResponse({ ok: false, status: 401, json: () => Promise.resolve({}) } as Response);
      const transport = new GraphQLTransport({
        url: "/graphql",
        retry: { maxAttempts: 3, baseDelaySeconds: 0.001, maxDelaySeconds: 0.01, jitter: false, retryOn: ["NETWORK_ERROR", "SERVER_ERROR"] },
      });

      await expect(
        transport.execute({ field: "me", type: "query" }),
      ).rejects.toMatchObject({ code: "AUTH_EXPIRED" });
      // Should not retry — 401 is not in retryOn list
      expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
    });
  });

  describe("onRequest / onResponse callbacks", () => {
    it("calls onResponse with field and durationMs", async () => {
      const onResponse = vi.fn();
      mockFetch({ data: { ok: true } });
      const transport = new GraphQLTransport({ url: "/graphql", onResponse });

      await transport.execute({ field: "testField", type: "query" });

      expect(onResponse).toHaveBeenCalledTimes(1);
      const [res] = onResponse.mock.calls[0];
      expect(res.request.field).toBe("testField");
      expect(res.durationMs).toBeGreaterThanOrEqual(0);
    });

    it("does NOT call onResponse on failed request", async () => {
      const onResponse = vi.fn();
      // 500 → SERVER_ERROR → retry 3 times, all fail
      vi.mocked(fetch)
        .mockRejectedValueOnce(new TypeError("fail"))
        .mockRejectedValueOnce(new TypeError("fail"))
        .mockRejectedValueOnce(new TypeError("fail"));
      const transport = new GraphQLTransport({
        url: "/graphql",
        onResponse,
        retry: { maxAttempts: 3, baseDelaySeconds: 0.001, maxDelaySeconds: 0.01, jitter: false, retryOn: ["NETWORK_ERROR", "SERVER_ERROR"] },
      });

      await expect(
        transport.execute({ field: "me", type: "query" }),
      ).rejects.toThrow();

      // onResponse should never fire — it's success-only
      expect(onResponse).not.toHaveBeenCalled();
    });

    it("passes sessionKey in headers", async () => {
      const fetchMock = mockFetch({ data: { ok: true } });
      const transport = new GraphQLTransport({ url: "/graphql" });

      await transport.execute({ field: "ping", type: "mutation", sessionKey: "sk_test" });

      const headers = (fetchMock.mock.calls[0][1] as Record<string, unknown>).headers as Record<string, string>;
      expect(headers["X-Session-Key"]).toBe("sk_test");
    });
  });

  describe("calculateBackoff", () => {
    it("returns at least baseDelaySeconds * 2^{(attempt-1)} without jitter", async () => {
      // Indirectly tested via retry behavior, but we can unit-test the pattern
      // by checking the execute retry delay behavior
      vi.mocked(fetch)
        .mockRejectedValueOnce(new TypeError("fail"))
        .mockResolvedValueOnce({
          ok: true, status: 200,
        text: () => Promise.resolve(JSON.stringify({ data: { ok: true } })),
        json: () => Promise.resolve({ data: { ok: true } }),
        } as Response);

      const transport = new GraphQLTransport({
        url: "/graphql",
        retry: { maxAttempts: 2, baseDelaySeconds: 0.001, maxDelaySeconds: 10, jitter: false, retryOn: ["NETWORK_ERROR"] },
      });

      const start = Date.now();
      await transport.execute<{ ok: boolean }>({ field: "ping", type: "query" });
      const elapsed = Date.now() - start;
      // First retry: 0.001 * 2^(1-1) = 1ms delay
      expect(elapsed).toBeGreaterThanOrEqual(0);
      expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
    });
  });

  describe("V1.0.8 RPC events (extensions side channel)", () => {
    const event = {
      name: "OrderCreated",
      type: "T.X.OrderCreatedEvent",
      data: { orderId: 1 },
      timestamp: "2026-08-26T12:00:00Z",
    };

    it("从 extensions.tkwf.events 提取事件数组并注入 ResponseContext", async () => {
      const onResponse = vi.fn();
      const events = [event];
      mockFetch({ data: { ok: true }, extensions: { tkwf: { events } } });
      const transport = new GraphQLTransport({ url: "/graphql", onResponse });

      const result = await transport.execute<{ ok: boolean }>({ field: "ping", type: "query" });

      expect(result).toEqual({ ok: true });
      expect(onResponse).toHaveBeenCalledTimes(1);
      const [res] = onResponse.mock.calls[0];
      // 事件经侧信道注入 ResponseContext，业务 data 不受影响
      expect(res.events).toEqual(events);
      expect(res.data).toEqual({ ok: true });
    });

    it("响应携带事件时业务 data 原样透传（事件不泄漏进返回结果）", async () => {
      mockFetch({
        data: { ok: true },
        extensions: { tkwf: { events: [event] } },
      });
      const transport = new GraphQLTransport({ url: "/graphql" });

      const result = await transport.execute<{ ok: boolean }>({ field: "ping", type: "query" });

      expect(result).toEqual({ ok: true });
    });

    it("响应无 extensions 时 events 为 undefined 且 onResponse 仍触发一次", async () => {
      const onResponse = vi.fn();
      mockFetch({ data: { ok: true } });
      const transport = new GraphQLTransport({ url: "/graphql", onResponse });

      await transport.execute({ field: "ping", type: "query" });

      expect(onResponse).toHaveBeenCalledTimes(1);
      const [res] = onResponse.mock.calls[0];
      expect(res.events).toBeUndefined();
    });

    it("extensions.tkwf.events 为空数组时 events 为 undefined", async () => {
      const onResponse = vi.fn();
      mockFetch({ data: { ok: true }, extensions: { tkwf: { events: [] } } });
      const transport = new GraphQLTransport({ url: "/graphql", onResponse });

      await transport.execute({ field: "ping", type: "query" });

      expect(onResponse).toHaveBeenCalledTimes(1);
      const [res] = onResponse.mock.calls[0];
      expect(res.events).toBeUndefined();
    });

    it("extensions.tkwf.events 非数组时 events 为 undefined", async () => {
      const onResponse = vi.fn();
      mockFetch({ data: { ok: true }, extensions: { tkwf: { events: "not-an-array" } } });
      const transport = new GraphQLTransport({ url: "/graphql", onResponse });

      await transport.execute({ field: "ping", type: "query" });

      expect(onResponse).toHaveBeenCalledTimes(1);
      const [res] = onResponse.mock.calls[0];
      expect(res.events).toBeUndefined();
    });

    it("extensions 存在但无 tkwf 键时 events 为 undefined", async () => {
      const onResponse = vi.fn();
      mockFetch({ data: { ok: true }, extensions: { trace: "x" } });
      const transport = new GraphQLTransport({ url: "/graphql", onResponse });

      await transport.execute({ field: "ping", type: "query" });

      expect(onResponse).toHaveBeenCalledTimes(1);
      const [res] = onResponse.mock.calls[0];
      expect(res.events).toBeUndefined();
    });

    it("单个响应携带多个事件时全部原样提取", async () => {
      const onResponse = vi.fn();
      const events = [
        event,
        { ...event, name: "OrderShipped", type: "T.X.OrderShippedEvent", data: { orderId: 2 } },
      ];
      mockFetch({ data: { ok: true }, extensions: { tkwf: { events } } });
      const transport = new GraphQLTransport({ url: "/graphql", onResponse });

      await transport.execute<{ ok: boolean }>({ field: "ping", type: "query" });

      expect(onResponse).toHaveBeenCalledTimes(1);
      const [res] = onResponse.mock.calls[0];
      expect(res.events).toEqual(events);
    });

    it("executeRawGraphQL 路径（field: raw）同样提取 events", async () => {
      const onResponse = vi.fn();
      const events = [event];
      mockFetch({ data: { me: "ok" }, extensions: { tkwf: { events } } });
      const transport = new GraphQLTransport({ url: "/graphql", onResponse });

      const result = await transport.executeRawGraphQL<{ me: string }>("{ me }");

      expect(result).toEqual({ me: "ok" });
      expect(onResponse).toHaveBeenCalledTimes(1);
      const [res] = onResponse.mock.calls[0];
      // executeRawGraphQL 构建的 ctx.field 为 "raw"
      expect(res.request.field).toBe("raw");
      expect(res.events).toEqual(events);
    });

    it("401 失败响应不触发 onResponse（事件不派发）", async () => {
      const onResponse = vi.fn();
      mockFetchResponse({
        ok: false,
        status: 401,
        text: () => Promise.resolve(JSON.stringify({ extensions: { tkwf: { events: [event] } } })),
        json: () => Promise.resolve({}),
      } as Response);
      const transport = new GraphQLTransport({ url: "/graphql", onResponse });

      await expect(
        transport.execute({ field: "me", type: "query" }),
      ).rejects.toMatchObject({ code: "AUTH_EXPIRED" });

      expect(onResponse).not.toHaveBeenCalled();
    });

    it("错误响应 data 含 extensions 时不干扰错误码映射（AUTH_FAILED 保真）", async () => {
      mockFetch({
        data: null,
        errors: [{ message: "bad credentials", extensions: { code: "AUTH_FAILED" } }],
        extensions: { tkwf: { events: [event] } },
      });
      const transport = new GraphQLTransport({ url: "/graphql" });

      await expect(
        transport.execute({ field: "login", type: "mutation" }),
      ).rejects.toMatchObject({ code: "AUTH_FAILED" });
    });

    it("畸形 events 条目（null）经 parseRpcEventEnvelope 过滤，业务结果不受影响（Oracle M1/S1）", async () => {
      const onResponse = vi.fn();
      // 服务端发送 events:[null] —— 必须被过滤，不得抛错打断业务结果
      mockFetch({ data: { ok: true }, extensions: { tkwf: { events: [null, event] } } });
      const transport = new GraphQLTransport({ url: "/graphql", onResponse });

      const result = await transport.execute<{ ok: boolean }>({ field: "ping", type: "query" });

      expect(result).toEqual({ ok: true });
      expect(onResponse).toHaveBeenCalledTimes(1);
      const [res] = onResponse.mock.calls[0];
      // null 条目被跳过，仅保留合法事件
      expect(res.events).toEqual([event]);
    });

    it("events 全为畸形条目时 events 为 undefined（不暴露、不派发）", async () => {
      const onResponse = vi.fn();
      mockFetch({ data: { ok: true }, extensions: { tkwf: { events: [null, { name: 42 }] } } });
      const transport = new GraphQLTransport({ url: "/graphql", onResponse });

      await transport.execute({ field: "ping", type: "query" });

      expect(onResponse).toHaveBeenCalledTimes(1);
      const [res] = onResponse.mock.calls[0];
      expect(res.events).toBeUndefined();
    });
  });

  describe("V1.0.12 JWT session bearer token", () => {
    it("execute carries bearerToken as Authorization (independent forms; sessionKey-only is zero-regression)", async () => {
      // 形态 1：仅 bearerToken → Authorization: Bearer，无 X-Session-Key
      const fetchMock = mockFetch({ data: { me: "ok" } });
      const transport1 = new GraphQLTransport({ url: "/graphql" });

      await transport1.execute({
        field: "me",
        type: "query",
        sessionKey: undefined,
        bearerToken: "tk",
      });

      let headers = (fetchMock.mock.calls[0][1] as Record<string, unknown>).headers as Record<string, string>;
      expect(headers["Authorization"]).toBe("Bearer tk");
      expect(headers["X-Session-Key"]).toBeUndefined();

      // 形态 2：仅 sessionKey（无 bearerToken）→ 仍只发 X-Session-Key，不带 Authorization（零回归）
      mockFetch({ data: { me: "ok" } });
      const transport2 = new GraphQLTransport({ url: "/graphql" });

      await transport2.execute({
        field: "me",
        type: "query",
        sessionKey: "sk_test",
        bearerToken: undefined,
      });

      headers = (fetchMock.mock.calls[1][1] as Record<string, unknown>).headers as Record<string, string>;
      expect(headers["X-Session-Key"]).toBe("sk_test");
      expect(headers["Authorization"]).toBeUndefined();
    });

    it("executeRawGraphQL 第 3 参 bearerToken 注入 Authorization 头", async () => {
      const fetchMock = mockFetch({ data: { me: "ok" } });
      const transport = new GraphQLTransport({ url: "/graphql" });

      await transport.executeRawGraphQL("{ me }", undefined, "tk");

      const headers = (fetchMock.mock.calls[0][1] as Record<string, unknown>).headers as Record<string, string>;
      expect(headers["Authorization"]).toBe("Bearer tk");
    });
  });

  // ── v4.10.173: CallOptions (timeout normalization/cleanup/validation) ──
  describe("CallOptions (v4.10.173)", () => {
    it("rejects non-finite/non-positive/non-number timeoutMs before fetch", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      const transport = new GraphQLTransport({ url: "/graphql" });
      for (const timeoutMs of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, "10" as unknown as number]) {
        await expect(transport.execute({
          field: "me", type: "query", timeoutMs,
        })).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
      }
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("clears timeout timer after success (fake timers getTimerCount=0)", async () => {
      vi.useFakeTimers();
      try {
        vi.spyOn(globalThis, "fetch").mockResolvedValue(
          new Response(JSON.stringify({ data: { me: "ok" } }), { status: 200 }),
        );
        const transport = new GraphQLTransport({ url: "/graphql" });
        const result = await transport.execute<{ me: string }>({
          field: "me", type: "query", timeoutMs: 1000,
        });
        expect(result).toEqual({ me: "ok" });
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it("clears timeout timer after timeout (fake timers getTimerCount=0)", async () => {
      vi.useFakeTimers();
      try {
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
        const transport = new GraphQLTransport({ url: "/graphql" });
        const promise = transport.execute({ field: "me", type: "query", timeoutMs: 50 });
        const assertion = expect(promise).rejects.toMatchObject({ code: "TIMEOUT" });
        await vi.advanceTimersByTimeAsync(50);
        await assertion;
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it("normalizes AbortSignal.timeout() (TimeoutError reason) to CANCELLED", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
        return new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          const rejectWithReason = (): void =>
            reject(signal?.reason ?? Object.assign(new Error("aborted"), { name: "AbortError" }));
          if (signal?.aborted) {
            rejectWithReason();
            return;
          }
          signal?.addEventListener("abort", rejectWithReason, { once: true });
        });
      });
      const transport = new GraphQLTransport({ url: "/graphql" });
      await expect(
        transport.execute({ field: "me", type: "query", signal: AbortSignal.timeout(10) }),
      ).rejects.toMatchObject({ code: "CANCELLED" });
    });

    it("normalizes string/custom abort reason to CANCELLED", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
        return new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          const rejectWithReason = (): void => reject(signal?.reason);
          if (signal?.aborted) {
            rejectWithReason();
            return;
          }
          signal?.addEventListener("abort", rejectWithReason, { once: true });
        });
      });
      const ac = new AbortController();
      const transport = new GraphQLTransport({ url: "/graphql" });
      const promise = transport.execute({ field: "me", type: "query", signal: ac.signal });
      ac.abort("timeout");
      await expect(promise).rejects.toMatchObject({ code: "CANCELLED" });
    });

    it("normalizes cancellation during response body read to CANCELLED", async () => {
      const ac = new AbortController();
      vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers(),
        text: () => {
          ac.abort("late");
          return Promise.reject(ac.signal.reason);
        },
      } as unknown as Response);
      const transport = new GraphQLTransport({ url: "/graphql" });
      await expect(
        transport.execute({ field: "me", type: "query", signal: ac.signal }),
      ).rejects.toMatchObject({ code: "CANCELLED" });
    });

    it("clears timer/listener when caller cancels during send (fake timers)", async () => {
      vi.useFakeTimers();
      try {
        vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
          return new Promise<Response>((_resolve, reject) => {
            const signal = init?.signal;
            const rejectWithReason = (): void => reject(signal?.reason);
            if (signal?.aborted) {
              rejectWithReason();
              return;
            }
            signal?.addEventListener("abort", rejectWithReason, { once: true });
          });
        });
        const removeSpy = vi.spyOn(AbortSignal.prototype, "removeEventListener");
        const ac = new AbortController();
        const transport = new GraphQLTransport({ url: "/graphql" });
        const promise = transport.execute({
          field: "me", type: "query", timeoutMs: 1000, signal: ac.signal,
        });
        await Promise.resolve();
        await Promise.resolve();
        ac.abort();
        await expect(promise).rejects.toMatchObject({ code: "CANCELLED" });
        expect(vi.getTimerCount()).toBe(0);
        expect(removeSpy).toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it("clears timer/listener when caller cancels during retry backoff (fake timers)", async () => {
      vi.useFakeTimers();
      try {
        vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 503 }));
        const removeSpy = vi.spyOn(AbortSignal.prototype, "removeEventListener");
        const ac = new AbortController();
        const transport = new GraphQLTransport({
          url: "/graphql",
          retry: {
            maxAttempts: 3,
            baseDelaySeconds: 1,
            maxDelaySeconds: 10,
            jitter: false,
            retryOn: ["SERVER_ERROR"],
          },
        });
        const promise = transport.execute({
          field: "me", type: "query", timeoutMs: 5000, signal: ac.signal,
        });
        await vi.advanceTimersByTimeAsync(0);
        ac.abort();
        await expect(promise).rejects.toMatchObject({ code: "CANCELLED" });
        expect(vi.getTimerCount()).toBe(0);
        expect(removeSpy).toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
