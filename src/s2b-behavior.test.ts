import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { GraphQLTransport } from "./transport";
import { BaseHttpTransport } from "./base-http-transport";
import { DomainClientError } from "./domain-client-error";

const retryConfig = {
  maxAttempts: 3,
  baseDelaySeconds: 0,
  maxDelaySeconds: 0,
  jitter: false,
  retryOn: ["NETWORK_ERROR", "SERVER_ERROR"] as ("NETWORK_ERROR" | "SERVER_ERROR")[],
};

describe("S2b behavior alignment (v4.10.169 / ADR152 G17/G18)", () => {
  beforeEach(() => {
    vi.spyOn(globalThis, "fetch").mockImplementation(
      () => Promise.resolve(new Response()),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("mutation network error does NOT retry by default", async () => {
    const fetchMock = vi.mocked(fetch).mockRejectedValue(new TypeError("network down"));
    const transport = new GraphQLTransport({ url: "/graphql", retry: { ...retryConfig } });

    await expect(
      transport.execute({ field: "createThing", type: "mutation", variables: { idempotencyKey: "k1" } }),
    ).rejects.toMatchObject({ code: "NETWORK_ERROR" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("query network error retries up to maxAttempts", async () => {
    const fetchMock = vi.mocked(fetch).mockRejectedValue(new TypeError("network down"));
    const transport = new GraphQLTransport({ url: "/graphql", retry: { ...retryConfig, maxAttempts: 3 } });

    await expect(
      transport.execute({ field: "listThings", type: "query" }),
    ).rejects.toMatchObject({ code: "NETWORK_ERROR" });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("mutation retries only when retryMutations=true AND idempotencyKey variable present", async () => {
    const fetchMock = vi.mocked(fetch).mockRejectedValue(new TypeError("network down"));
    const transport = new GraphQLTransport({
      url: "/graphql",
      retry: { ...retryConfig, maxAttempts: 2, retryMutations: true },
    });

    await expect(
      transport.execute({ field: "createThing", type: "mutation", variables: { name: "x" } }),
    ).rejects.toMatchObject({ code: "NETWORK_ERROR" });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockClear();
    await expect(
      transport.execute({ field: "createThing", type: "mutation", variables: { name: "x", idempotency_key: "key-1" } }),
    ).rejects.toMatchObject({ code: "NETWORK_ERROR" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("429 is never retried even if retryOn includes RATE_LIMITED", async () => {
    const fetchMock = vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 429,
      text: () => Promise.resolve(JSON.stringify({ retryAfterSeconds: 1 })),
      headers: new Headers(),
    } as unknown as Response);
    const transport = new GraphQLTransport({
      url: "/graphql",
      retry: { ...retryConfig, maxAttempts: 3, retryOn: ["RATE_LIMITED"] },
    });

    await expect(
      transport.execute({ field: "sendSms", type: "query" }),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("backoff delay is cancellable by AbortSignal", async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError("network down"));
    const controller = new AbortController();
    const transport = new GraphQLTransport({
      url: "/graphql",
      retry: { ...retryConfig, maxAttempts: 2, baseDelaySeconds: 30 },
    });

    const promise = transport.execute({ field: "listThings", type: "query", signal: controller.signal });
    // 等待首次 fetch 失败并进入退避等待
    await Promise.resolve();
    await Promise.resolve();
    controller.abort();

    await expect(promise).rejects.toMatchObject({ code: "CANCELLED" });
  });

  it("BaseHttpTransport.isOperationRetryable rules", () => {
    const ctx = { field: "f", type: "mutation" as const, variables: {}, timestamp: "" };
    const net = new DomainClientError("net", "NETWORK_ERROR");
    expect(BaseHttpTransport.isOperationRetryable(net, ctx, false)).toBe(false);
    expect(BaseHttpTransport.isOperationRetryable(net, { ...ctx, variables: { idempotencyKey: "k" } }, false)).toBe(false);
    expect(BaseHttpTransport.isOperationRetryable(net, { ...ctx, variables: { idempotencyKey: "k" } }, true)).toBe(true);
    expect(BaseHttpTransport.isOperationRetryable(net, { ...ctx, type: "query" }, true)).toBe(true);
    expect(BaseHttpTransport.isOperationRetryable(new DomainClientError("429", "RATE_LIMITED"), { ...ctx, type: "query" }, true)).toBe(false);
    // Unified exclusions (v4.10.172): deterministic/cancel/timeout never retry.
    for (const code of ["INVALID_ARGUMENT", "CANCELLED", "TIMEOUT"] as const) {
      expect(
        BaseHttpTransport.isOperationRetryable(new DomainClientError(code, code), { ...ctx, type: "query" }, true),
      ).toBe(false);
    }
  });
});
