import type { DomainClientErrorMeta } from "./domain-client-error.js";
import type { ErrorCode } from "./domain-client-error.js";
import { DomainClientError, toErrorCode } from "./domain-client-error.js";
import { BaseHttpTransport } from "./base-http-transport.js";
import type { RpcEventData } from "./event.js";
import { parseRpcEventEnvelope } from "./event.js";

export interface RequestContext {
  field: string;
  type: "query" | "mutation";
  variables?: Record<string, unknown>;
  /** V4.9.26: 显式变量 GraphQL 类型声明。用于对象/复杂输入类型（如 LoginContextInput），
   * 默认 inferGraphQLType 对对象只能推断为 JSON，无法匹配 schema 的具体输入类型。 */
  variableTypes?: Record<string, string>;
  /** Effective abort signal (caller signal / timeout combined) visible to hooks and fetch. */
  signal?: AbortSignal;
  /** v4.10.173: per-call timeout budget in ms (validated finite > 0 before I/O). */
  timeoutMs?: number;
  /** v4.10.173: per-call tenant override (undefined inherit, null/blank suppress, value trim). */
  tenantId?: number | string | null;
  /** v4.10.173: per-call idempotency key — retry eligibility only (never injected into wire variables). */
  idempotencyKey?: string;
  timestamp: string;
}

/**
 * v4.10.173: unified per-call options (ADR158).
 *
 * Logical cross-SDK options: `signal` / `timeoutMs` / `tenantId` / `idempotencyKey`.
 * TS codegen extensions `selection` and `variableTypes` are intentionally superset
 * fields (documented language extension; shared fixture only drives the 4 logical fields).
 */
export interface TkwfCallOptions {
  /** Caller cancellation; first-wins against timeoutMs. */
  signal?: AbortSignal;
  /** Positive finite timeout budget (ms) covering the whole logical call incl. retry/backoff. */
  timeoutMs?: number;
  /** Three-state tenant override: undefined inherit host/provider; null/blank suppress; value trims. */
  tenantId?: number | string | null;
  /** Retry eligibility only (mutations with retryMutations=true); does NOT add a wire variable. */
  idempotencyKey?: string;
  /** TS codegen-only selection override. */
  selection?: string;
  /** TS codegen-only variable type override. */
  variableTypes?: Record<string, string>;
}

/**
 * v4.10.185 (B-30/C-33): projects the four logical CallOptions fields onto a
 * transport operation / RequestContext, omitting undefined keys.
 */
export function logicalCallOptions(callOptions?: TkwfCallOptions): {
  signal?: AbortSignal;
  timeoutMs?: number;
  tenantId?: number | string | null;
  idempotencyKey?: string;
} {
  if (!callOptions) return {};
  return {
    ...(callOptions.signal !== undefined ? { signal: callOptions.signal } : {}),
    ...(callOptions.timeoutMs !== undefined ? { timeoutMs: callOptions.timeoutMs } : {}),
    ...(callOptions.tenantId !== undefined ? { tenantId: callOptions.tenantId } : {}),
    ...(callOptions.idempotencyKey !== undefined ? { idempotencyKey: callOptions.idempotencyKey } : {}),
  };
}

/** v4.10.185 (C-33): fail-loud timeout validation before pre-cancel / I/O (ADR158). */
export function validateCallOptionsTimeout(callOptions?: TkwfCallOptions): void {
  const timeoutMs = callOptions?.timeoutMs;
  if (
    timeoutMs !== undefined &&
    !(typeof timeoutMs === "number" && Number.isFinite(timeoutMs) && timeoutMs > 0)
  ) {
    throw new DomainClientError(
      "timeoutMs must be a positive finite number.",
      "INVALID_ARGUMENT",
    );
  }
}

export interface ResponseContext<T = unknown> {
  data: T;
  durationMs: number;
  request: RequestContext;
  /** V1.0.8: RPC 响应携带事件（ADR33 侧信道）。无事件时为 undefined。 */
  events?: RpcEventData[];
}

export type SignHandler = (context: {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
  timestamp: string;
}) => Record<string, string> | Promise<Record<string, string>>;

export interface TransportOptions {
  url: string;
  signHandler?: SignHandler;
  onRequest?: (
    req: RequestContext,
  ) => void | RequestContext | Promise<RequestContext | void>;
  onResponse?: (res: ResponseContext, req: RequestContext) => void;
  retry?: {
    maxAttempts: number;
    baseDelaySeconds: number;
    maxDelaySeconds: number;
    jitter: boolean;
    retryOn: ErrorCode[];
    /**
     * v4.10.169 (ADR152 G17): mutation 默认不重试；仅当显式设为 true 且请求变量携带
     * idempotencyKey / idempotency_key 字符串（服务端 [IdempotentFilter] 幂等键参数）时才重试。
     * 429 永不自动重试（无论 retryOn 是否包含 RATE_LIMITED）。
     */
    retryMutations?: boolean;
  };
  /**
   * v4.10.169 (ADR152 G14): 多租户传播（场景 B）——请求头 `X-Tenant-Id`。
   * 三态：undefined=未配置不发送；number/string=发送该值；null=显式抑制。
   */
  tenantId?: number | string | null;
  /** 动态租户来源（优先于静态 tenantId；返回 undefined/null = 显式抑制不发送）。 */
  tenantIdProvider?: () => number | string | null | undefined;
}

/**
 * v4.10.188 (C-1 / R1 M-4): capability marker — transport returns the raw operation result
 * (REST flat DTO) instead of a GraphQL `{ [field]: value }` envelope. `ServiceProxy` checks
 * this marker and returns the result as-is (no field-name heuristic); custom transports may
 * declare `rawResult: true` to opt into the same contract.
 */
export interface TkwfRawResultTransport {
  readonly rawResult: true;
}

export function isRawResultTransport(transport: unknown): transport is TkwfRawResultTransport {
  return (
    transport !== null &&
    typeof transport === "object" &&
    (transport as { rawResult?: unknown }).rawResult === true
  );
}

export interface Transport {
  execute<T>(operation: {
    field: string;
    type: "query" | "mutation";
    variables?: Record<string, unknown>;
    /** V4.9.26: 显式变量 GraphQL 类型声明。覆盖 inferGraphQLType 的自动推断（后者对 complex object 只能返回 JSON）。 */
    variableTypes?: Record<string, string>;
    sessionKey?: string;
    /** V1.0.12: 外部 IdP（JWT）会话的 Bearer 凭据——携带 Authorization: Bearer <bearerToken>。 */
    bearerToken?: string;
    signal?: AbortSignal;
    selection?: string;
    /** v4.10.173: per-call options (unified CallOptions). */
    timeoutMs?: number;
    tenantId?: number | string | null;
    idempotencyKey?: string;
  }): Promise<T>;

  /** V4.9.20 / v4.10.173: 执行原始 GraphQL 查询字符串（QueryBuilder 使用）。 */
  executeRawGraphQL<T>(
    query: string,
    sessionKey?: string,
    bearerToken?: string,
    options?: TkwfCallOptions,
  ): Promise<T>;

  // ── V1.0.12: 外部 IdP 登录能力（P3 能力即注册，null 即不支持）──
  /**
   * V1.0.12: 外部 IdP 登录——对接认证中心 `POST {base}{urlMap["loginByExternal"]}`
   *（默认 `/api/auth/login/external/{channelType}`）。仅 RestTransport 实现；
   * GraphQLTransport 不注册（null = 不支持，调用方守卫抛 EXTERNAL_LOGIN_FAILED）。
   */
  loginByExternal?(input: {
    channelType: string;
    parameters: Record<string, string>;
    callOptions?: TkwfCallOptions;
  }): Promise<ExternalLoginResult>;

  /** V1.0.12: 外部 IdP 会话续期——`POST {base}{urlMap["refreshToken"] ?? "/api/auth/refresh"}`，
   *  body `{ refresh_token }`（snake_case 单键——服务端 `RefreshRequest` `[JsonPropertyName]` 契约）。仅 RestTransport 实现。 */
  refreshToken?(input: {
    refreshToken: string;
    callOptions?: TkwfCallOptions;
  }): Promise<ExternalLoginResult>;

  // ── V1.1.0: 票据族三端点（P3 能力即注册，null 即不支持——仅 RestTransport 实现）──

  /**
   * V1.1.0: 票据 SPA 兑现——`POST {base}{urlMap["loginByTicket"] ?? "/api/auth/login/ticket"}`，
   * body `{ ticket, channel_id }`（事件取 OpenId 链路"票 → token1"前端兑换面；null-claimant 票）。
   */
  loginByTicket?(input: {
    ticket: string;
    channelId?: string;
    callOptions?: TkwfCallOptions;
  }): Promise<ExternalLoginResult>;

  /**
   * V1.1.0: 业务兑票——`POST {base}{urlMap["redeemTicket"] ?? "/api/auth/login/ticket/redeem"}`，
   * body `{ ticket }`（服务端到服务端；不建会话不发 token → `FederatedTicketPayload` 明文）。
   */
  redeemTicket?(input: {
    ticket: string;
    callOptions?: TkwfCallOptions;
  }): Promise<RedeemedTicketPayload>;

  /**
   * V1.1.0: 票据换令牌 PKCE——`POST {base}{urlMap["exchangeTicket"] ?? "/api/auth/ticket/exchange"}`，
   * body `{ ticket, code_verifier, app_id, state? }`。**verifier 显式参数**——PKCE verifier 在签发侧
   * 确定并自持（存 hash），SDK 仅做换取侧；内部生成必不匹配（恒 TICKET_INVALID）。
   */
  exchangeTicket?(input: {
    ticket: string;
    codeVerifier: string;
    appId: string;
    state?: string;
    callOptions?: TkwfCallOptions;
  }): Promise<ExternalLoginResult>;
}

/**
 * V1.0.12: 外部 IdP 登录结果——与服务端 AuthCenter `TokenResponse` 逻辑 1:1 映射（P2 下游纯消费）。
 * 服务端 wire 为 snake_case（`AuthCenter.Abstractions` `[JsonPropertyName]`：`access_token` / `refresh_token` /
 * `token_type` / `expires_in`）；`RestTransport` 边界经 `parseTokenResponse` 归一为本接口 camelCase 4 字段
 * （`accessToken` / `refreshToken` / `tokenType` / `expiresIn`）。严格 4 字段（不含 userName/displayName——
 * 服务端无此二字段，JWT claims 亦无显示名；消费方按需另调 profile API，N2）。
 */
export interface ExternalLoginResult {
  accessToken: string;
  refreshToken: string;
  tokenType: string;   // "Bearer"
  expiresIn: number;   // 秒（服务端 ExpiresIn int）
}

/**
 * V1.1.0: 业务兑票（`POST auth/login/ticket/redeem`）→ 服务端 `FederatedTicketPayload` 明文
 *（11 字段 + extensions；**不建会话不发 token**——业务后端持票兑 payload 自建会员会话）。
 */
export interface RedeemedTicketPayload {
  provider: string;
  channelType: string;
  channelId: string;
  channelAlias?: string;
  externalUserId: string;
  unionId?: string;
  platformUid?: string;
  assurance?: string;
  iat?: number;
  exp?: number;
  jti?: string;
  /** 平台扩展字典（原样透传） */
  extensions?: Record<string, unknown>;
}

/**
 * GraphQL transport implementation.
 *
 * Builds a GraphQL document from the operation parameters, then delegates
 * the HTTP lifecycle (interceptors, signing, fetch, retry) to BaseHttpTransport.
 */
export class GraphQLTransport extends BaseHttpTransport {
  constructor(options: TransportOptions) {
    super(options);
  }

  async execute<T>(operation: {
    field: string;
    type: "query" | "mutation";
    variables?: Record<string, unknown>;
    variableTypes?: Record<string, string>;
    sessionKey?: string;
    bearerToken?: string;
    signal?: AbortSignal;
    selection?: string;
    timeoutMs?: number;
    tenantId?: number | string | null;
    idempotencyKey?: string;
  }): Promise<T> {
    const {
      field, type, variables, variableTypes, sessionKey, bearerToken, signal, selection,
      timeoutMs, tenantId, idempotencyKey,
    } = operation;

    // Build GraphQL document
    const varNames = variables ? Object.keys(variables) : [];
    const varDecl =
      varNames.length > 0
        ? `(${varNames.map((v) => `$${v}: ${variableTypes?.[v] ?? inferGraphQLType(variables![v])}`).join(", ")})`
        : "";
    const varPass =
      varNames.length > 0
        ? `(${varNames.map((v) => `${v}: $${v}`).join(", ")})`
        : "";

    const sel = selection ? ` { ${selection} }` : "";
    const document = `${type}${varDecl} { ${field}${varPass}${sel} }`;

    // Prepare request
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (sessionKey) headers["X-Session-Key"] = sessionKey;
    // V1.0.12: JWT 会话 Bearer 携带（与 X-Session-Key 并列，两形态互斥由 DomainClientUser 保证）
    if (bearerToken) headers["Authorization"] = `Bearer ${bearerToken}`;

    const timestamp = new Date().toISOString();
    const ctx: RequestContext = {
      field, type, variables, variableTypes, signal, timestamp,
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      ...(tenantId !== undefined ? { tenantId } : {}),
      ...(idempotencyKey !== undefined ? { idempotencyKey } : {}),
    };

    return this.executeHttp<T>(
      {
        url: this.options.url,
        method: "POST",
        headers,
        body: JSON.stringify({ query: document, variables }),
      },
      ctx,
    );
  }

  protected parseResponse<T>(json: unknown, status: number): T {
    const { data, errors } = json as { data?: T; errors?: unknown[] };
    if (errors?.length) {
      const firstErr = errors[0] as {
        message?: string;
        extensions?: Record<string, unknown>;
      } | undefined;
      const errCode = toErrorCode(status, errors);
      // v4.10.169 (G5): GraphQL extensions 信封字段（translationKey/messageArgs/traceId）透传
      const ext = firstErr?.extensions;
      const meta: DomainClientErrorMeta = {
        httpStatus: status,
        details: errors,
      };
      if (typeof ext?.translationKey === "string" && ext.translationKey.length > 0)
        meta.translationKey = ext.translationKey;
      if (Array.isArray(ext?.messageArgs))
        meta.messageArgs = ext.messageArgs;
      if (typeof ext?.traceId === "string" && ext.traceId.length > 0)
        meta.traceId = ext.traceId;
      throw new DomainClientError(
        firstErr?.message ?? "GraphQL error",
        errCode,
        errors,
        undefined,
        meta,
      );
    }
    return data as T;
  }

  protected extractEvents(json: unknown, _headers: Headers): RpcEventData[] | undefined {
    const extensions = (json as { extensions?: { tkwf?: { events?: unknown[] } } })?.extensions?.tkwf?.events;
    if (!Array.isArray(extensions) || extensions.length === 0) return undefined;
    // Oracle S1: 与 REST 路径一致，经 parseRpcEventEnvelope 逐条过滤——畸形条目（如 null/缺 name）
    // 不进入 res.events，也不暴露给用户 onResponse（对齐"单条失败不丢整个侧信道"语义）。
    const events = parseRpcEventEnvelope({ events: extensions });
    return events.length ? events : undefined;
  }

  // V4.9.20 / v4.10.173: 执行原始 GraphQL 查询字符串（QueryBuilder 使用）。
  // 复用 BaseHttpTransport 的签名/拦截器/重试链路；位置 signal 参数已删除（统一 options）。
  async executeRawGraphQL<T>(
    query: string,
    sessionKey?: string,
    bearerToken?: string,
    options?: TkwfCallOptions,
  ): Promise<T> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (sessionKey) headers["X-Session-Key"] = sessionKey;
    if (bearerToken) headers["Authorization"] = `Bearer ${bearerToken}`;  // V1.0.12
    const timestamp = new Date().toISOString();
    const ctx: RequestContext = {
      field: "raw",
      type: "query",
      timestamp,
      ...(options?.signal !== undefined ? { signal: options.signal } : {}),
      ...(options?.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
      ...(options?.tenantId !== undefined ? { tenantId: options.tenantId } : {}),
      ...(options?.idempotencyKey !== undefined ? { idempotencyKey: options.idempotencyKey } : {}),
    };
    return this.executeHttp<T>(
      { url: this.options.url, method: "POST", headers, body: JSON.stringify({ query }) },
      ctx,
    );
  }
}

function inferGraphQLType(value: unknown): string {
  if (value === null || value === undefined) return "String!";
  if (typeof value === "number") return Number.isInteger(value) ? "Int!" : "Float!";
  if (typeof value === "boolean") return "Boolean!";
  if (Array.isArray(value))
    return `[${inferGraphQLType(value[0])}]`;
  if (typeof value === "object") return "JSON";
  return "String!";
}
