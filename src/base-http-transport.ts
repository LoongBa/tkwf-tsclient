import type { ErrorCode, DomainClientErrorMeta } from "./domain-client-error.js";
import { DomainClientError, toErrorCode } from "./domain-client-error.js";
import type {
  Transport,
  TransportOptions,
  RequestContext,
  ResponseContext,
} from "./transport.js";
import type { RpcEventData } from "./event.js";

/**
 * Base class for HTTP-based transport implementations.
 *
 * Provides the common HTTP lifecycle:
 * ① onRequest interceptor → ② signHandler → ③ fetch + retry → ④ onResponse callback
 *
 * Subclasses only need to implement:
 * - `execute()` — builds protocol-specific request body
 * - `parseResponse()` — extracts result from protocol-specific response format
 */
export abstract class BaseHttpTransport implements Transport {
  protected options: TransportOptions;

  constructor(options: TransportOptions) {
    const defaultRetry = { maxAttempts: 3, baseDelaySeconds: 1, maxDelaySeconds: 10, jitter: true, retryOn: ["NETWORK_ERROR", "SERVER_ERROR"] as ErrorCode[] };
    this.options = {
      ...options,
      retry: options.retry ?? defaultRetry,
    };
  }

  abstract execute<T>(operation: {
    field: string;
    type: "query" | "mutation";
    variables?: Record<string, unknown>;
    variableTypes?: Record<string, string>;
    sessionKey?: string;
    bearerToken?: string;  // V1.0.12
    signal?: AbortSignal;
    selection?: string;
    timeoutMs?: number;
    tenantId?: number | string | null;
    idempotencyKey?: string;
  }): Promise<T>;

  /** V4.9.20 / v4.10.173: 执行原始 GraphQL 查询字符串（QueryBuilder 使用）。 */
  abstract executeRawGraphQL<T>(
    query: string,
    sessionKey?: string,
    bearerToken?: string,
    options?: import("./transport.js").TkwfCallOptions,
  ): Promise<T>;

  /**
   * Execute an HTTP request through the full lifecycle.
   *
   * @param request - The pre-built HTTP request (url, method, headers, body string or FormData)
   * @param ctx     - Request context for interceptors and timing
   */
  protected async executeHttp<T>(
    request: {
      url: string;
      method: string;
      headers: Record<string, string>;
      body: string | FormData;
      /** v4.10.188 (C-1) R1 MAJOR-2: per-request credentials (default "same-origin"; upload keeps "include"). */
      credentials?: RequestCredentials;
    },
    ctx: RequestContext,
  ): Promise<T> {
    const startTime =
      typeof performance !== "undefined" ? performance.now() : Date.now();

    // ⓪ v4.10.173: validate timeoutMs BEFORE pre-cancellation and before any I/O / hooks.
    const timeoutMs = ctx.timeoutMs;
    if (
      timeoutMs !== undefined &&
      !(typeof timeoutMs === "number" && Number.isFinite(timeoutMs) && timeoutMs > 0)
    ) {
      throw new DomainClientError(
        "timeoutMs must be a positive finite number.",
        "INVALID_ARGUMENT",
      );
    }

    // ⓪a v4.10.185 (C-33): pre-cancelled caller fails fast before hooks / I/O (parity with Dart/ArkTS).
    if (ctx.signal?.aborted === true) {
      throw new DomainClientError("Request cancelled", "CANCELLED");
    }

    // ⓪b First-wins cancel/timeout composition (only when timeoutMs is present).
    let controller: AbortController | undefined;
    let callerSignal: AbortSignal | undefined;
    let onCallerAbort: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    if (timeoutMs !== undefined) {
      controller = new AbortController();
      callerSignal = ctx.signal;
      if (callerSignal) {
        if (callerSignal.aborted) {
          controller.abort();
        } else {
          const ctrl = controller;
          onCallerAbort = () => {
            if (!ctrl.signal.aborted) ctrl.abort();
          };
          callerSignal.addEventListener("abort", onCallerAbort, { once: true });
        }
      }
      const ctrl = controller;
      timer = setTimeout(() => {
        if (ctrl.signal.aborted) return; // first-wins: caller already cancelled
        timedOut = true;
        ctrl.abort();
      }, timeoutMs);
      ctx.signal = ctrl.signal;
    }

    try {
      // ① onRequest interceptor — may mutate ctx
      if (this.options.onRequest) {
        const modified = await this.options.onRequest(ctx);
        if (modified) Object.assign(ctx, modified);
      }

      // ①b v4.10.169 (G14) / v4.10.173: 租户传播——X-Tenant-Id（三态；call > provider > static）
      const tenantId = this.resolveTenantId(ctx);
      if (
        tenantId !== undefined &&
        !Object.keys(request.headers).some((k) => k.toLowerCase() === "x-tenant-id")
      ) {
        request.headers["X-Tenant-Id"] = tenantId;
      }

      // ② signHandler — adds extra headers（v4.10.188: FormData 上传不伪造 body 字符串）
      if (this.options.signHandler) {
        const extraHeaders = await this.options.signHandler({
          url: request.url,
          method: request.method,
          headers: request.headers,
          body: typeof request.body === "string" ? request.body : undefined,
          timestamp: ctx.timestamp,
        });
        Object.assign(request.headers, extraHeaders);
      }

      // ③ fetch + retry
      const { data, json, headers } = await this.executeWithRetry<{
        data: T; json: unknown; headers: Headers;
      }>(async () => {
        let response: Response;
        try {
          response = await fetch(request.url, {
            method: request.method,
            headers: request.headers,
            credentials: request.credentials ?? "same-origin",
            signal: ctx.signal,
            body: (request.body as BodyInit) || undefined,
          });
        } catch (err) {
          if (ctx.signal?.aborted) {
            throw new DomainClientError(
              "Request cancelled",
              "CANCELLED",
              err instanceof Error ? err : undefined,
            );
          }
          if (err instanceof TypeError) {
            throw new DomainClientError("Network error", "NETWORK_ERROR", err);
          }
          throw err;
        }

      // Read response body text first (needed for error code parsing)
      const bodyText = await response.text();

      // HTTP status → canonical error code
      if (response.status === 401) {
        const errCode = toErrorCode(401, undefined, bodyText);
        const meta = BaseHttpTransport.parseErrorMeta(bodyText, response.status);
        throw new DomainClientError(
          errCode === "AUTH_REQUIRED" ? "未登录或会话已过期" :
          errCode === "AUTH_FAILED" || errCode === "INVALID_CREDENTIALS" ? "登录失败，用户名或密码错误" :
          "Session expired",
          errCode, 401, undefined, meta);
      }
      if (response.status === 429) {
        // V1.1.0（P1-3 闭环）：429 不再丢弃 body/headers——解析 retryAfterSeconds 挂错误扩展字段，
        // 供调用方驱动倒计时（DMP send-code 429 body `retryAfterSeconds`；平台端点 `Retry-After` 头）。
        // 状态码保持固定 RATE_LIMITED 映射（与 body `rate_limited`/`TICKET_RATE_LIMITED` 语义等价，
        // 不改变既有 retryOn/RATE_LIMITED 行为）；SDK 不自动重试 429（RATE_LIMITED 不在默认 retryOn）。
        const retryAfterSeconds = BaseHttpTransport.parseRetryAfter(bodyText, response.headers);
        const meta = BaseHttpTransport.parseErrorMeta(bodyText, response.status);
        throw new DomainClientError("Rate limited", "RATE_LIMITED", undefined, retryAfterSeconds, meta);
      }
      if (!response.ok) {
        // V1.0.15: 传入 bodyText 供 toErrorCode 开放业务码透传（400/403 的 {"error":"<code>"} 此前被丢弃恒 UNKNOWN）
        const errCode = toErrorCode(response.status, undefined, bodyText);
        const meta = BaseHttpTransport.parseErrorMeta(bodyText, response.status);
        throw new DomainClientError(`HTTP ${response.status}`, errCode, undefined, undefined, meta);
      }

      const json = JSON.parse(bodyText);
      const data = this.parseResponse<T>(json, response.status);
      return { data, json, headers: response.headers };
    }, ctx);

    // ④ onResponse callback
    const durationMs =
      typeof performance !== "undefined"
        ? performance.now() - startTime
        : Date.now() - (startTime as number);

    const events = this.extractEvents(json, headers);
    if (this.options.onResponse) {
      this.options.onResponse(
        { data: data as T, durationMs, request: ctx, ...(events ? { events } : {}) } satisfies ResponseContext<T>,
        ctx,
      );
    }

    return data as T;
    } catch (err) {
      if (timedOut) {
        throw new DomainClientError(
          "Request timed out",
          "TIMEOUT",
          err instanceof Error ? err : undefined,
        );
      }
      if (ctx.signal?.aborted && !(err instanceof DomainClientError)) {
        throw new DomainClientError(
          "Request cancelled",
          "CANCELLED",
          err instanceof Error ? err : undefined,
        );
      }
      throw err;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      if (callerSignal && onCallerAbort) {
        callerSignal.removeEventListener("abort", onCallerAbort);
      }
    }
  }

  /**
   * Parse the HTTP JSON response body.
   * Subclasses override this to handle protocol-specific response formats.
   *
   * @param json   - Parsed JSON from the response body
   * @param status - HTTP status code (for error mapping)
   */
  protected abstract parseResponse<T>(json: unknown, status: number): T;

  /**
   * V1.0.8: 从响应中提取 RPC 事件载荷（ADR33 侧信道）。
   * @param json    - 已解析的响应 JSON（GraphQL 用 extensions；REST 用不到）
   * @param headers - fetch Response 头（REST 用 X-TKWF-Events）
   * @returns 事件数组；无事件返回 undefined
   */
  protected extractEvents(_json: unknown, _headers: Headers): RpcEventData[] | undefined {
    return undefined;
  }

  // ── v4.10.169 (G14/G5) helpers ──────────────────────────────────────────

  /**
   * v4.10.173: resolves `X-Tenant-Id` with per-call override precedence:
   * `ctx.tenantId !== undefined` wins over provider/static. Within override:
   * null/blank suppresses; number/string sends trimmed text. Without override:
   * provider > static; provider returning null/undefined/blank suppresses.
   */
  protected resolveTenantId(ctx?: RequestContext): string | undefined {
    if (ctx && ctx.tenantId !== undefined) {
      if (ctx.tenantId === null) return undefined;
      const text = String(ctx.tenantId).trim();
      return text.length > 0 ? text : undefined;
    }
    const raw = this.options.tenantIdProvider
      ? this.options.tenantIdProvider()
      : this.options.tenantId;
    if (raw === undefined || raw === null) return undefined;
    const text = String(raw).trim();
    return text.length > 0 ? text : undefined;
  }

  /** 从 ProblemDetails 响应体解析错误信封字段（translationKey/messageArgs/traceId；details=body）。 */
  protected static parseErrorMeta(
    bodyText: string,
    httpStatus: number,
  ): DomainClientErrorMeta {
    const meta: DomainClientErrorMeta = { httpStatus };
    if (!bodyText) return meta;
    try {
      const body = JSON.parse(bodyText) as Record<string, unknown>;
      if (typeof body.translationKey === "string" && body.translationKey.length > 0)
        meta.translationKey = body.translationKey;
      if (Array.isArray(body.messageArgs))
        meta.messageArgs = body.messageArgs;
      if (typeof body.traceId === "string" && body.traceId.length > 0)
        meta.traceId = body.traceId;
      meta.details = body;
    } catch {
      // 非 JSON body（纯文本）——仅保留 httpStatus
    }
    return meta;
  }

  // ── Retry machinery ──────────────────────────────────────────────────────

  private async executeWithRetry<T>(
    fn: () => Promise<T>,
    ctx: RequestContext,
    attempt: number = 0,
  ): Promise<T> {
    const retryConfig = this.options.retry!;
    try {
      return await fn();
    } catch (err) {
      const retryableError =
        err instanceof DomainClientError && retryConfig.retryOn.includes(err.code);
      const isRetryable =
        retryableError &&
        attempt + 1 < retryConfig.maxAttempts &&
        BaseHttpTransport.isOperationRetryable(
          err as DomainClientError,
          ctx,
          retryConfig.retryMutations === true,
        );

      if (isRetryable) {
        const delayMs =
          BaseHttpTransport.calculateBackoff(
            attempt + 1,
            retryConfig.baseDelaySeconds,
            retryConfig.maxDelaySeconds,
            retryConfig.jitter,
          ) * 1000;
        await BaseHttpTransport.delay(delayMs, ctx.signal);
        return this.executeWithRetry(fn, ctx, attempt + 1);
      }
      throw err;
    }
  }

  /**
   * v4.10.169 (ADR152 G17) / v4.10.172 (ADR157 unified exclusions):
   * - unified exclusion set (takes precedence over explicit retryOn):
   *   RATE_LIMITED / INVALID_ARGUMENT / CANCELLED / TIMEOUT never auto-retry;
   * - query retries per retryOn;
   * - mutation does not retry by default; only when retryMutations=true and
   *   ctx.variables carries a non-empty string `idempotencyKey` / `idempotency_key`
   *   (server [IdempotentFilter] idempotency key argument).
   */
  static isOperationRetryable(
    err: DomainClientError,
    ctx: RequestContext,
    retryMutations: boolean,
  ): boolean {
    // Unified exclusion set (v4.10.172): deterministic failures / cancellation /
    // exhausted timeout budget never retry, even if explicitly listed in retryOn.
    if (
      err.code === "RATE_LIMITED" ||
      err.code === "INVALID_ARGUMENT" ||
      err.code === "CANCELLED" ||
      err.code === "TIMEOUT"
    ) return false;
    if (ctx.type === "query") return true;
    if (!retryMutations) return false;
    // v4.10.173: direct per-call idempotencyKey (retry eligibility only; never injected into wire vars).
    const direct = ctx.idempotencyKey;
    if (typeof direct === "string" && direct.trim().length > 0) return true;
    const vars = ctx.variables ?? {};
    for (const key of ["idempotencyKey", "idempotency_key"]) {
      const v = vars[key];
      if (typeof v === "string" && v.trim().length > 0) return true;
    }
    return false;
  }

  /** v4.10.169 (G17): 退避等待可被 AbortSignal 中断（中断抛 CANCELLED，不继续重试）。 */
  static delay(ms: number, signal?: AbortSignal): Promise<void> {
    if (!signal) return new Promise((resolve) => setTimeout(resolve, ms));
    if (signal.aborted) {
      return Promise.reject(new DomainClientError("Request cancelled", "CANCELLED"));
    }
    return new Promise((resolve, reject) => {
      const onAbort = (): void => {
        clearTimeout(timer);
        reject(new DomainClientError("Request cancelled", "CANCELLED"));
      };
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  /** Exponential backoff with optional jitter */
  static calculateBackoff(
    attempt: number,
    baseSeconds: number,
    maxSeconds: number,
    jitter: boolean,
  ): number {
    const delay = Math.min(baseSeconds * Math.pow(2, attempt - 1), maxSeconds);
    return jitter ? delay * (0.5 + Math.random() * 0.5) : delay;
  }

  /**
   * V1.1.0（P1-3）：从 429 响应解析重试等待秒数——优先级：
   * 1. body `retryAfterSeconds`（DMP 端点契约，number 或字符串数字）
   * 2. body `retryAfter`（同形态兜底）
   * 3. `Retry-After` 响应头（平台端点：整秒数，或 HTTP-date 按当前时钟差计算）
   * 解析失败/缺失 → undefined（调用方按自身策略，如固定提示）。
   */
  private static parseRetryAfter(bodyText: string, headers: Headers): number | undefined {
    if (bodyText) {
      try {
        const body = JSON.parse(bodyText) as Record<string, unknown>;
        for (const key of ["retryAfterSeconds", "retryAfter"]) {
          const v = body?.[key];
          if (typeof v === "number" && Number.isFinite(v) && v >= 0) return v;
          if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) && Number(v) >= 0) {
            return Number(v);
          }
        }
      } catch { /* body 非 JSON（如纯文本）→ 走 Retry-After 头 */ }
    }
    const header = headers?.get?.("Retry-After");
    if (header) {
      const seconds = Number(header);
      if (Number.isFinite(seconds) && seconds >= 0) return seconds;
      const date = Date.parse(header);
      if (Number.isFinite(date)) return Math.max(0, Math.ceil((date - Date.now()) / 1000));
    }
    return undefined;
  }
}
