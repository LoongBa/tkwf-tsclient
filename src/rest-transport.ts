import { DomainClientError } from "./domain-client-error.js";
import { logicalCallOptions } from "./transport.js";
import type { RequestContext, TransportOptions, ExternalLoginResult, RedeemedTicketPayload, TkwfCallOptions, TkwfRawResultTransport } from "./transport.js";
import { BaseHttpTransport } from "./base-http-transport.js";
import { parseRpcEventEnvelope, base64UrlDecode, type RpcEventData } from "./event.js";
import { QueryString } from "./query-string.js";

/**
 * 默认外部 IdP 登录端点 path（V1.0.12）——对齐认证中心 AuthCenter RoutePrefix 默认 `/api/auth`
 * （`AuthCenterEndpointOptions.RoutePrefix`，探索实证）。消费方可经 `urlMap["loginByExternal"]` 覆盖。
 * 支持 `{channelType}` 模板参数（urlMap 模板扩展，仅 loginByExternal 使用）。
 */
const DEFAULT_EXTERNAL_LOGIN_PATH = "/api/auth/login/external/{channelType}";

/** 默认 refresh 端点 path（V1.0.12）——AuthCenter `POST {prefix}/refresh`。 */
const DEFAULT_REFRESH_PATH = "/api/auth/refresh";

// ── V1.1.0: 票据族默认端点 path（对齐认证中心 AuthCenter RoutePrefix 默认 `/api/auth`；均可用 urlMap 覆盖）──

/** 票据 SPA 兑现（V0.10.0）——`POST {prefix}/login/ticket`。 */
const DEFAULT_LOGIN_BY_TICKET_PATH = "/api/auth/login/ticket";
/** 业务兑票（V0.14.0）——`POST {prefix}/login/ticket/redeem`。 */
const DEFAULT_REDEEM_TICKET_PATH = "/api/auth/login/ticket/redeem";
/** 票据换令牌 PKCE——`POST {prefix}/ticket/exchange`。 */
const DEFAULT_EXCHANGE_TICKET_PATH = "/api/auth/ticket/exchange";

/**
 * V1.11.2 (BD-001): AuthCenter `TokenResponse` wire 归一化——
 * 服务端现行契约（`AuthCenter.Abstractions` `[JsonPropertyName]` 单一 snake_case）：
 * `access_token` / `refresh_token` / `token_type` / `expires_in`。
 * SDK 对外 `ExternalLoginResult` 为 camelCase 严格 4 字段；响应读取 snake 优先、旧版 camelCase 兜底
 * （兜底为补丁兼容过渡，待消费方全部对接 AuthCenter ≥ V0.22.0 后移除）。
 * 仅做 wire 形状归一（字段类型由服务端 DTO 保证）；非对象输入安全返回四字段 undefined。
 * 缺 `access_token` 不在此抛错——由领域层 `applyExternalSession` / `loginByExternal` / `refreshJwt`
 * 守卫为 `JWT_SESSION_INVALID`（失败时不落损坏会话）。
 * 注：`onResponse` 钩子观察到的是服务端原始 wire 响应体（snake_case），归一仅作用于能力方法返回值。
 */
function parseTokenResponse(raw: unknown): ExternalLoginResult {
  const record =
    raw !== null && typeof raw === "object"
      ? (raw as Record<string, unknown>)
      : {};
  return {
    accessToken: (record.access_token ?? record.accessToken) as string,
    refreshToken: (record.refresh_token ?? record.refreshToken) as string,
    tokenType: (record.token_type ?? record.tokenType) as string,
    expiresIn: (record.expires_in ?? record.expiresIn) as number,
  };
}

// ── v4.10.174 (ADR159): IR rest 元数据封闭集与显式内置边界 ──

/** REST HTTP 动词封闭集（对齐服务端 `RestEndpointConvention.ToHttpMethod`）。 */
const REST_METHODS: ReadonlySet<string> = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);

/** SDK 内置短信门禁能力字段（无 IR 操作元数据；仅此三项沿用固定 POST + JSON body）。 */
const REST_BUILTIN_CONVENTION_FIELDS: ReadonlyArray<string> = Object.freeze([
  "auth/sms/chaptcha",
  "auth/sms/send-code",
  "auth/sms/login",
]);

/** IR `rest` 元数据：HTTP 动词字面量封闭集。 */
export type TkwfRestMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** IR `rest` 绑定来源字面量封闭集。 */
export type TkwfRestBindingSource = "Route" | "Query" | "Body" | "None";

/** 单条 REST 参数绑定（生成期由 IR `rest.bindings` 规范化）。 */
export interface TkwfRestBinding {
  name: string;
  source: TkwfRestBindingSource;
  wireName: string;
  isBodyWrapper: boolean;
}

/**
 * REST 操作元数据（`contract.ir.json` 的 `operations[].rest` 消费形态）。
 * 由三端 emitter 输出为生成常量 `restOperations` / manifest `restOperations`；
 * TS `RestTransport` 是唯一完整运行期消费者（Dart/ArkTS 运行期 fail-loud，P2）。
 */
export interface TkwfRestOperationMeta {
  method: TkwfRestMethod;
  route: string;
  moduleKey: string;
  moduleDefaultPrefix: string;
  subDomain?: string;
  subDomainRoutePrefix?: string;
  bindings: ReadonlyArray<TkwfRestBinding>;
}

/** v4.10.188 (C-1b): 前缀漂移诊断模式（默认 warn）。 */
export type TkwfRestPrefixDiagnosticsMode = "off" | "warn" | "strict";

/** v4.10.211 (ADR174): 单条前缀漂移（四端同一规范，单 REST 根无 scope）。 */
export interface TkwfRestPrefixDrift {
  kind: "basePath" | "modulePrefix";
  moduleKey: string | null;
  clientValue: string;
  serverValue: string | null;
}

/** v4.10.211 (ADR174): 服务端运行时路由清单 v2（GET /_tk/rest-routing）。`protocolPrefixes` 仅观测，不参与比较。 */
export interface TkwfRestRoutingManifest {
  schemaVersion?: number;
  restBasePath: string;
  modules: Record<string, string>;
  /** 观测字段（宿主根协议前缀）；客户端忽略，不参与漂移比较。 */
  protocolPrefixes?: ReadonlyArray<string>;
}

/** v4.10.188 (C-1): uploadFile 统一 TkwfCallOptions 选项对象（破坏性签名收敛）。 */
export interface TkwfUploadOptions {
  fieldName?: string;
  extraFields?: Record<string, string>;
  sessionKey?: string;
  bearerToken?: string;
  callOptions?: TkwfCallOptions;
}

export interface RestTransportOptions extends TransportOptions {
  /**
   * URL path prefix prepended to the operation path (default: `"/api"`).
   *
   * Full URL for meta-driven operations:
   * `{url}/{pathPrefix}/{modulePrefix}/{effectiveSubDomain?}/{route}` (empty segments omitted).
   * `effectiveSubDomain` is present only when `meta.subDomain` is non-empty; a non-empty
   * `meta.subDomainRoutePrefix` overrides it (leading slashes trimmed, never concatenated).
   * Explicit `urlMap[field]` overrides this prefix (full path below host root).
   */
  pathPrefix?: string;

  /**
   * Explicit URL path overrides per field name (escape hatch).
   * When provided, the operation path becomes `{urlMap[field]}` (host-root path);
   * meta `method`/`bindings`/`Query` are still used and route placeholders are substituted.
   * For fields without meta the legacy convention (query→GET query / mutation→POST body)
   * applies as an explicit escape hatch.
   */
  urlMap?: Record<string, string>;

  /**
   * v4.10.174 (ADR159): 权威 REST 操作元数据（`contract.ir.json` → emitter `restOperations`）。
   * 缺失该字段元数据的操作默认 fail-loud（`INVALID_ARGUMENT`），不回退 `{pathPrefix}/{field}` 约定。
   */
  restOperations?: Readonly<Record<string, TkwfRestOperationMeta>>;

  /**
   * v4.10.174 (ADR159): 运行期模块前缀覆盖（对齐 `TKWF:Api:Modules:{Key}:Prefix`）：
   * `restModulePrefixes[moduleKey]`（含显式 `""` 清除前缀）优先于 `moduleDefaultPrefix`。
   * 空/空白键构造期 fail-loud。
   */
  restModulePrefixes?: Readonly<Record<string, string>>;

  /**
   * v4.10.211 (ADR174): 前缀漂移诊断模式（默认 `"warn"`）：
   * 首次 meta 路径 REST 调用前 single-flight 拉取服务端路由清单（匿名/无重试/3s/无拦截器），
   * 对比逻辑前缀（restDiagnosticPrefix，未设回退 pathPrefix）与生效模块前缀；
   * `warn` 告警+回调继续，`strict` 抛 INVALID_ARGUMENT，`off` 关闭。
   * manifest 不可达：warn 静默放行（旧服务端），strict 抛错。
   */
  restPrefixDiagnostics?: TkwfRestPrefixDiagnosticsMode;

  /**
   * v4.10.211 (ADR174): 逻辑前缀（**仅用于漂移比较**；app 相对路径，与 manifest 同语义，
   * **不含部署 PathBase** 如 `/m/{mid}`）。未设时回退实际 `pathPrefix`；实际请求 URL 拼接不受影响。
   */
  restDiagnosticPrefix?: string;

  /** v4.10.188 (C-1b): manifest 路径（host 根相对路径，默认 `/_tk/rest-routing`）。 */
  restPrefixManifestPath?: string;

  /** v4.10.188 (C-1b): 漂移回调（warn 模式触发；异常隔离）。 */
  onRestPrefixDrift?: (drifts: TkwfRestPrefixDrift[]) => void;
}

/**
 * v4.10.211 (ADR174): 四端同一比较规范——路径前缀 / 模块前缀漂移比较器
 * （共享向量 `prefixDiagnostics` 锁定；C#/TS/Dart/ArkTS 语义一致，单 REST 根无 scope）。
 *
 * - basePath：有操作时比较一次——`diagnosticPrefix` 规范化（trim '/'）与 manifest `restBasePath`
 *   不等 → `{kind:"basePath", moduleKey:null, ...}`。
 * - modulePrefix：对每个非空 moduleKey（field ASCII 序首个操作的 moduleDefaultPrefix 为默认），
 *   客户端生效前缀（restModulePrefixes[key] ?? default）与服务端 manifest.modules[key]（缺失=null）比较。
 * - 排序：kind（basePath 先）→ moduleKey 升序。
 */
export function diffRestRouting(
  manifest: TkwfRestRoutingManifest,
  diagnosticPrefix: string | undefined,
  restModulePrefixes: Readonly<Record<string, string>> | undefined,
  operations: Readonly<Record<string, TkwfRestOperationMeta>>,
): TkwfRestPrefixDrift[] {
  const normalize = (value: string | undefined | null): string =>
    (value ?? "").trim().replace(/^\/+/, "").replace(/\/+$/, "");
  const entries = Object.keys(operations).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((field) => ({ field, meta: operations[field] }));
  const drifts: TkwfRestPrefixDrift[] = [];
  const clientBase = normalize(diagnosticPrefix);
  if (entries.length > 0) {
    const serverBase = normalize(manifest.restBasePath);
    if (clientBase !== serverBase) {
      drifts.push({ kind: "basePath", moduleKey: null, clientValue: clientBase, serverValue: serverBase });
    }
  }

  const moduleDefaults = new Map<string, string>();
  for (const e of entries) {
    const key = e.meta.moduleKey ?? "";
    if (key.length > 0 && !moduleDefaults.has(key)) {
      moduleDefaults.set(key, e.meta.moduleDefaultPrefix ?? "");
    }
  }
  for (const key of [...moduleDefaults.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    const hasOverride = restModulePrefixes !== undefined && hasOwn(restModulePrefixes, key);
    const clientPrefix = normalize(hasOverride ? restModulePrefixes![key] : moduleDefaults.get(key));
    const hasServer = Object.prototype.hasOwnProperty.call(manifest.modules ?? {}, key);
    const serverPrefix = hasServer ? normalize(manifest.modules[key]) : null;
    if (clientPrefix !== serverPrefix) {
      drifts.push({
        kind: "modulePrefix",
        moduleKey: key,
        clientValue: clientPrefix,
        serverValue: serverPrefix,
      });
    }
  }

  const kindRank = (d: TkwfRestPrefixDrift): number => (d.kind === "basePath" ? 0 : 1);
  const cmp = (a: string | null, b: string | null): number => {
    const left = a ?? "";
    const right = b ?? "";
    return left < right ? -1 : left > right ? 1 : 0;
  };
  drifts.sort((a, b) =>
    kindRank(a) - kindRank(b) || cmp(a.moduleKey, b.moduleKey));
  return drifts;
}

/**
 * REST transport implementation (v4.10.174 / ADR159).
 *
 * `execute()` 以契约 IR 生成的 `restOperations` 为权威输入：
 * - HTTP 方法/路由/Route 占位符/Query 追加/Body 单 DTO/模块前缀均来自 `TkwfRestOperationMeta`；
 *   `restOperations[field]` 缺失且无显式 `urlMap[field]`（且非内置 `auth/sms/*`）→ `INVALID_ARGUMENT`；
 * - `restModulePrefixes[moduleKey]`（含 `""` 清除）优先于 `moduleDefaultPrefix`；
 *   `subDomain/subDomainRoutePrefix` 按服务端嵌套组语义消费（v4.10.185 / C-34）：
 *   仅 `subDomain` 非空才产生段，`subDomainRoutePrefix`（非空时）覆盖 `subDomain`（非交替回退）；
 * - `selection` 忽略（REST 不做字段投影）；`IsBodyWrapper=true`/多 Body/`GET·HEAD` 非空 Body fail-loud。
 * - 显式 `urlMap[field]` 覆盖路径（宿主根路径，仍用 meta method/bindings/Query 与占位符替换）；
 *   无 meta 的 `urlMap[field]` 为 legacy 逃逸口（query→GET query / mutation→POST JSON body）。
 * - 内置 `auth/sms/chaptcha|send-code|login` 固定 `POST + JSON body`（显式 SDK 能力边界）。
 * - 文件上传走 `uploadFile()`（不经 `restOperations`）。
 *
 * @example
 * ```ts
 * import { restOperations } from "./gql/ts-client.g";
 * const transport = new RestTransport({
 *   url: "http://localhost:5000",
 *   restOperations,
 *   restModulePrefixes: { AuthCenter: "auth" },
 *   signHandler: mySignHandler,
 * });
 * const result = await transport.execute({
 *   field: "listStores",
 *   type: "query",
 * });
 * // → GET {url}/{pathPrefix}/{modulePrefix}/{effectiveSubDomain?}/{meta.route}（按生成元数据执行）
 * ```
 */
function hasOwn(obj: object | null | undefined, key: string): boolean {
  return obj !== null && obj !== undefined && Object.prototype.hasOwnProperty.call(obj, key);
}

function restArgError(field: string, detail: string): DomainClientError {
  return new DomainClientError(`REST operation "${field}": ${detail}`, "INVALID_ARGUMENT");
}

function normalizeRestMethod(raw: unknown, field: string): TkwfRestMethod {
  if (typeof raw !== "string") {
    throw restArgError(field, "rest method metadata is missing or not a string.");
  }
  const method = raw.trim().toUpperCase();
  if (!REST_METHODS.has(method)) {
    throw restArgError(field, `unsupported REST method "${raw}" (expected one of GET/POST/PUT/PATCH/DELETE).`);
  }
  return method as TkwfRestMethod;
}

function normalizeRestSource(raw: unknown, field: string): TkwfRestBindingSource {
  if (typeof raw !== "string") {
    throw restArgError(field, "binding source is missing or not a string.");
  }
  switch (raw.trim().toLowerCase()) {
    case "route":
      return "Route";
    case "query":
      return "Query";
    case "body":
      return "Body";
    case "none":
      return "None";
    default:
      throw restArgError(field, `unsupported REST binding source "${raw}" (expected Route/Query/Body/None).`);
  }
}

/** 仅读取对象自有属性，避免 `constructor`/`__proto__`/`toString` 等原型链键被当作参数值。 */
function readOwnVariable(variables: Record<string, unknown> | undefined, name: string): unknown {
  return hasOwn(variables, name) ? variables![name] : undefined;
}

/** Body JSON 序列化失败（循环引用/BigInt 等）统一归一为 `INVALID_ARGUMENT`。 */
function serializeJsonBody(value: unknown, field: string, label: string): string {
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(value);
  } catch (err) {
    throw restArgError(
      field,
      `${label} is not JSON-serializable: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (serialized === undefined) {
    throw restArgError(field, `${label} is not JSON-serializable.`);
  }
  return serialized;
}

function scalarWireString(value: unknown): string | undefined {
  switch (typeof value) {
    case "string":
      return value;
    case "number":
    case "boolean":
      return String(value);
    case "bigint":
      return value.toString();
    default:
      return undefined;
  }
}

function trimRouteSlashes(value: string): string {
  return value.replace(/^\/+/, "").replace(/\/+$/, "");
}

/**
 * Route 占位符替换——逐行对齐 C# `ApiServiceClientBase.SubstituteRouteValues`：
 * `{` 后取首个 `}`；未闭合余串原样透传；token trim、前导 `*` 再去 trimStart；
 * 名截断于 `: ? =` 并 trim；空名原样保留 `{...}`；缺失/undefined/null → fail-loud；
 * 标量转字符串后 `encodeURIComponent`（差异：`Uri.EscapeDataString` 的 5 字符集，见 ADR159）。
 */
function substituteRestRoute(
  template: string,
  routeValues: Record<string, unknown>,
  field: string,
): string {
  if (!template.includes("{")) return template;
  let out = "";
  let i = 0;
  while (i < template.length) {
    const open = template.indexOf("{", i);
    if (open < 0) {
      out += template.slice(i);
      break;
    }
    const close = template.indexOf("}", open + 1);
    if (close < 0) {
      out += template.slice(i);
      break;
    }
    out += template.slice(i, open);
    let token = template.slice(open + 1, close).trim();
    if (token.startsWith("*")) token = token.slice(1).trimStart();
    let end = -1;
    for (const ch of [":", "?", "="]) {
      const idx = token.indexOf(ch);
      if (idx >= 0 && (end < 0 || idx < end)) end = idx;
    }
    const name = (end >= 0 ? token.slice(0, end) : token).trim();
    if (name.length === 0) {
      out += template.slice(open, close + 1);
      i = close + 1;
      continue;
    }
    const value = hasOwn(routeValues, name) ? routeValues[name] : undefined;
    if (value === undefined || value === null) {
      throw restArgError(
        field,
        `route placeholder "{${token}}" is missing a route value for parameter "${name}".`,
      );
    }
    const scalar = scalarWireString(value);
    if (scalar === undefined) {
      throw restArgError(
        field,
        `route placeholder "{${token}}" parameter "${name}" must be a scalar value.`,
      );
    }
    out += encodeURIComponent(scalar);
    i = close + 1;
  }
  return out;
}

/** Query 串追加——对齐 C# `AppendQueryValues`：null/undefined 跳过、声明序、键不编码、值编码。 */
function appendRestQuery(
  path: string,
  queryItems: ReadonlyArray<[string, unknown]>,
  field: string,
): string {
  let out = path;
  const separator = path.includes("?") ? "&" : "?";
  let first = true;
  for (const [key, value] of queryItems) {
    if (value === undefined || value === null) continue;
    const scalar = scalarWireString(value);
    if (scalar === undefined) {
      throw restArgError(field, `query parameter "${key}" must be a scalar value.`);
    }
    out += (first ? separator : "&") + key + "=" + encodeURIComponent(scalar);
    first = false;
  }
  return out;
}

export class RestTransport extends BaseHttpTransport implements TkwfRawResultTransport {
  /** v4.10.188 (C-1 / R1 M-4): REST 返回平铺 DTO（非 GraphQL envelope）；ServiceProxy 按标记直返结果。 */
  readonly rawResult = true as const;

  private pathPrefix: string;
  private urlMap?: Record<string, string>;
  private restOperations?: Readonly<Record<string, TkwfRestOperationMeta>>;
  private restModulePrefixes?: Readonly<Record<string, string>>;
  private restPrefixDiagnostics: TkwfRestPrefixDiagnosticsMode;
  private restDiagnosticPrefix: string;
  private restPrefixManifestPath: string;
  private onRestPrefixDrift?: (drifts: TkwfRestPrefixDrift[]) => void;
  private prefixManifestTask?: Promise<TkwfRestRoutingManifest | null>;

  constructor(options: RestTransportOptions) {
    super(options);
    if (options.restModulePrefixes) {
      for (const [key, value] of Object.entries(options.restModulePrefixes)) {
        if (key.trim().length === 0) {
          throw new DomainClientError(
            "RestTransport restModulePrefixes contains an empty module key.",
            "INVALID_ARGUMENT",
          );
        }
        if (key !== key.trim()) {
          throw new DomainClientError(
            `RestTransport restModulePrefixes module key "${key}" must not have leading or trailing whitespace.`,
            "INVALID_ARGUMENT",
          );
        }
        if (typeof value !== "string") {
          throw new DomainClientError(
            `RestTransport restModulePrefixes value for module key "${key}" must be a string.`,
            "INVALID_ARGUMENT",
          );
        }
      }
    }
    this.pathPrefix = options.pathPrefix ?? "/api";
    this.urlMap = options.urlMap;
    this.restOperations = options.restOperations;
    this.restModulePrefixes = options.restModulePrefixes;
    const mode = options.restPrefixDiagnostics ?? "warn";
    if (mode !== "off" && mode !== "warn" && mode !== "strict") {
      throw new DomainClientError(
        `RestTransport restPrefixDiagnostics must be "off"|"warn"|"strict" (got ${JSON.stringify(mode)}).`,
        "INVALID_ARGUMENT",
      );
    }
    this.restPrefixDiagnostics = mode;
    this.restDiagnosticPrefix = options.restDiagnosticPrefix ?? this.pathPrefix;
    this.restPrefixManifestPath = options.restPrefixManifestPath ?? "/_tk/rest-routing";
    this.onRestPrefixDrift = options.onRestPrefixDrift;
  }

  /**
   * v4.10.188 (C-1b): lazy single-flight manifest fetch + per-call prefix drift comparison.
   * Contract: GET `{url 去尾斜杠}{manifestPath}`; anonymous (no auth headers), no retry,
   * fixed 3s timeout, independent of transport interceptors; failure => unavailable.
   */
  private async checkPrefixDiagnostics(
    field: string,
    meta: TkwfRestOperationMeta | undefined,
  ): Promise<void> {
    const mode = this.restPrefixDiagnostics;
    if (mode === "off") return;
    if (!this.prefixManifestTask) {
      this.prefixManifestTask = this.fetchRoutingManifest();
    }
    const manifest = await this.prefixManifestTask;
    if (manifest === null) {
      if (mode === "strict") {
        throw new DomainClientError(
          `REST routing manifest is unavailable at "${this.restPrefixManifestPath}" (strict prefix diagnostics). ` +
          "Ensure the server enables REST via UseApiService(opt => opt.UseRest()) (maps /_tk/rest-routing anonymously) or set restPrefixDiagnostics to \"warn\"/\"off\".",
          "INVALID_ARGUMENT",
        );
      }
      return;
    }
    const synthetic: TkwfRestOperationMeta = meta ?? {
      method: "POST",
      route: "",
      moduleKey: "",
      moduleDefaultPrefix: "",
      bindings: [],
    };
    const drifts = diffRestRouting(
      manifest,
      this.restDiagnosticPrefix,
      this.restModulePrefixes,
      { [field]: synthetic },
    );
    if (drifts.length === 0) return;
    const detail = drifts.map((d) =>
      d.kind === "basePath"
        ? `basePath: client='${d.clientValue}' server='${d.serverValue}'`
        : `modulePrefix[${d.moduleKey}]: client='${d.clientValue}' server='${d.serverValue ?? "<missing>"}'`,
    ).join("; ") + " — check TKWF:Api:RestBasePath / TKWF:Api:Modules:{Key}:Prefix and client restModulePrefixes/restPathPrefix/restDiagnosticPrefix.";
    if (mode === "strict") {
      throw new DomainClientError(`REST prefix drift detected before request: ${detail}`, "INVALID_ARGUMENT");
    }
    console.warn(`[tkwf] REST prefix drift (operation "${field}"): ${detail}`);
    try {
      this.onRestPrefixDrift?.(drifts);
    } catch {
      // Diagnostic callback failures are isolated and never block business calls.
    }
  }

  private async fetchRoutingManifest(): Promise<TkwfRestRoutingManifest | null> {
    const base = this.options.url.replace(/\/+$/, "");
    const manifestPath = this.restPrefixManifestPath.startsWith("/")
      ? this.restPrefixManifestPath
      : "/" + this.restPrefixManifestPath;
    const controller = typeof AbortController !== "undefined" ? new AbortController() : undefined;
    const timer = controller ? setTimeout(() => controller.abort(), 3000) : undefined;
    try {
      const response = await fetch(`${base}${manifestPath}`, {
        method: "GET",
        headers: { Accept: "application/json" },
        credentials: "same-origin",
        signal: controller?.signal,
      });
      if (!response.ok) return null;
      const raw = await response.json() as unknown;
      return RestTransport.parseManifest(raw);
    } catch {
      return null;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  private static parseManifest(raw: unknown): TkwfRestRoutingManifest | null {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
    const rec = raw as Record<string, unknown>;
    if (typeof rec.restBasePath !== "string") return null;
    if (rec.modules === null || typeof rec.modules !== "object" || Array.isArray(rec.modules)) return null;
    const modules: Record<string, string> = {};
    for (const [key, value] of Object.entries(rec.modules as Record<string, unknown>)) {
      if (typeof value !== "string") return null;
      modules[key] = value;
    }
    // v4.10.211 (ADR174): 单 REST 根；忽略 protocolPrefixes（观测字段）、旧 extensionRestBasePath 与未知字段。
    return {
      schemaVersion: typeof rec.schemaVersion === "number" ? rec.schemaVersion : undefined,
      restBasePath: rec.restBasePath,
      modules,
    };
  }

  async execute<T>(operation: {
    field: string;
    type: "query" | "mutation";
    variables?: Record<string, unknown>;
    sessionKey?: string;
    bearerToken?: string;  // V1.0.12
    signal?: AbortSignal;
    selection?: string;
    timeoutMs?: number;
    tenantId?: number | string | null;
    idempotencyKey?: string;
  }): Promise<T> {
    const {
      field, type, variables, sessionKey, bearerToken, signal, selection,
      timeoutMs, tenantId, idempotencyKey,
    } = operation;

    const headers: Record<string, string> = {};
    if (sessionKey) headers["X-Session-Key"] = sessionKey;
    // V1.0.12: JWT 会话 Bearer 携带
    if (bearerToken) headers["Authorization"] = `Bearer ${bearerToken}`;

    let method: string;
    let url: string;
    let body = "";

    const meta = hasOwn(this.restOperations, field)
      ? this.restOperations![field]
      : undefined;

    if (meta !== undefined) {
      // ── v4.10.174 (ADR159): IR rest 元数据权威路径 ──
      if (meta === null || typeof meta !== "object") {
        throw restArgError(field, "rest metadata must be an object.");
      }
      method = normalizeRestMethod(meta.method, field);
      if (typeof meta.route !== "string" || meta.route.trim().length === 0) {
        throw restArgError(field, "rest metadata route must be a non-empty string.");
      }
      if (typeof meta.moduleKey !== "string") {
        throw restArgError(field, "rest metadata moduleKey must be a string.");
      }
      if (typeof meta.moduleDefaultPrefix !== "string") {
        throw restArgError(field, "rest metadata moduleDefaultPrefix must be a string.");
      }
      if (meta.subDomain !== undefined && typeof meta.subDomain !== "string") {
        throw restArgError(field, "rest metadata subDomain must be a string when present.");
      }
      if (meta.subDomainRoutePrefix !== undefined && typeof meta.subDomainRoutePrefix !== "string") {
        throw restArgError(field, "rest metadata subDomainRoutePrefix must be a string when present.");
      }
      if (!Array.isArray(meta.bindings)) {
        throw restArgError(field, "rest metadata bindings must be an array.");
      }

      const routeValues: Record<string, unknown> = Object.create(null);
      const queryItems: Array<[string, unknown]> = [];
      const bodyBindings: TkwfRestBinding[] = [];

      for (const binding of meta.bindings) {
        if (binding === null || typeof binding !== "object") {
          throw restArgError(field, "rest binding must be an object.");
        }
        if (typeof binding.name !== "string" || typeof binding.wireName !== "string") {
          throw restArgError(field, "rest binding name/wireName must be strings.");
        }
        if (typeof binding.isBodyWrapper !== "boolean") {
          throw restArgError(field, "rest binding isBodyWrapper must be a boolean.");
        }
        const source = normalizeRestSource(binding.source, field);
        const wireKey = binding.wireName.length > 0 ? binding.wireName : binding.name;
        switch (source) {
          case "Route":
            routeValues[wireKey] = readOwnVariable(variables, binding.name);
            break;
          case "Query":
            queryItems.push([wireKey, readOwnVariable(variables, binding.name)]);
            break;
          case "Body":
            bodyBindings.push(binding);
            break;
          case "None":
            break;
        }
      }

      const wrapperMode = bodyBindings.some((b) => b.isBodyWrapper);
      if (wrapperMode && bodyBindings.some((b) => !b.isBodyWrapper)) {
        throw restArgError(
          field,
          `mixed IsBodyWrapper and plain Body bindings are not supported (${bodyBindings.map((b) => b.name).join(", ")}).`,
        );
      }
      if (!wrapperMode && bodyBindings.length > 1) {
        throw restArgError(
          field,
          `multiple Body bindings are not supported (${bodyBindings.map((b) => b.name).join(", ")}).`,
        );
      }

      const hasExplicitUrl = hasOwn(this.urlMap, field);
      let path: string;
      if (hasExplicitUrl) {
        const explicitPath = this.urlMap![field];
        if (typeof explicitPath !== "string") {
          throw restArgError(field, "restUrlMap override must be a string path.");
        }
        path = substituteRestRoute(explicitPath, routeValues, field);
      } else {
        let prefix: string;
        if (hasOwn(this.restModulePrefixes, meta.moduleKey)) {
          const override = this.restModulePrefixes![meta.moduleKey];
          if (typeof override !== "string") {
            throw restArgError(field, `restModulePrefixes["${meta.moduleKey}"] must be a string.`);
          }
          prefix = override;
        } else {
          prefix = meta.moduleDefaultPrefix;
        }
        const substitutedRoute = substituteRestRoute(meta.route, routeValues, field);
        // v4.10.185 (B-30/C-34): 对齐服务端 hasSubDomain 守卫——仅 subDomain 非空才产生段；
        // subDomainRoutePrefix（非空时）覆盖 subDomain（非交替回退）；仅 TrimStart('/') 对齐服务端 MapGroup。
        const effectiveSubDomain = meta.subDomain
          ? (meta.subDomainRoutePrefix ? meta.subDomainRoutePrefix.replace(/^\/+/, "") : meta.subDomain)
          : "";
        const segments = [
          trimRouteSlashes(this.pathPrefix),
          trimRouteSlashes(prefix),
          trimRouteSlashes(effectiveSubDomain),
          substitutedRoute.replace(/^\/+/, ""),
        ].filter((segment) => segment.length > 0);
        path = segments.length > 0 ? "/" + segments.join("/") : "/";
      }
      path = appendRestQuery(path, queryItems, field);

      let bodyValue: unknown;
      let hasBody: boolean;
      if (wrapperMode) {
        // v4.10.188 (C-1): IsBodyWrapper=true —— 构造服务端 {Method}Request record 同形 JSON 对象
        // （键=wireName、顺序=绑定声明序、缺省值显式 null）。
        const wrapper: Record<string, unknown> = Object.create(null);
        for (const b of bodyBindings) {
          const key = b.wireName.length > 0 ? b.wireName : b.name;
          wrapper[key] = readOwnVariable(variables, b.name) ?? null;
        }
        bodyValue = wrapper;
        hasBody = true;
      } else {
        if (bodyBindings.length === 1) {
          bodyValue = readOwnVariable(variables, bodyBindings[0].name);
        }
        hasBody = bodyValue !== undefined && bodyValue !== null;
      }
      if ((method === "GET" || method === "HEAD") && hasBody) {
        throw restArgError(
          field,
          `method ${method} cannot carry a JSON body (fetch rejects GET/HEAD bodies).`,
        );
      }
      if (hasBody) {
        if (wrapperMode) {
          body = serializeJsonBody(bodyValue, field, "Wrapped Body");
        } else {
          body = serializeJsonBody(
            bodyValue,
            field,
            `Body parameter "${bodyBindings[0].name}"`,
          );
        }
        headers["Content-Type"] = "application/json";
      }
      url = `${this.options.url}${path}`;
    } else if (REST_BUILTIN_CONVENTION_FIELDS.includes(field)) {
      // ── 显式内置边界：SDK 短信门禁能力（无 IR 操作元数据；仅此三项固定 POST body）──
      // 有意先于通用 legacy urlMap 分支：内置字段即使有 urlMap 路径覆盖也保持 POST + JSON body。
      method = "POST";
      const urlPath = hasOwn(this.urlMap, field)
        ? this.urlMap![field]
        : `${this.pathPrefix}/${field}`;
      if (typeof urlPath !== "string") {
        throw restArgError(field, "restUrlMap override must be a string path.");
      }
      url = `${this.options.url}${urlPath}`;
      body = serializeJsonBody(variables ?? {}, field, "REST built-in request variables");
      headers["Content-Type"] = "application/json";
    } else if (hasOwn(this.urlMap, field)) {
      // ── 显式逃逸口（无 meta 的 legacy urlMap override）──
      const explicitPath = this.urlMap![field];
      if (typeof explicitPath !== "string") {
        throw restArgError(field, "restUrlMap override must be a string path.");
      }
      method = type === "query" ? "GET" : "POST";
      if (method === "GET") {
        const mergedVars = { ...(variables ?? {}) } as Record<string, unknown>;
        if (selection) {
          mergedVars.fields = RestTransport.selectionToFields(selection);
        }
        url = `${this.options.url}${explicitPath}${QueryString.composite(mergedVars)}`;
      } else {
        url = `${this.options.url}${explicitPath}`;
        body = serializeJsonBody(variables ?? {}, field, "REST legacy request variables");
        headers["Content-Type"] = "application/json";
      }
    } else {
      throw new DomainClientError(
        `REST operation "${field}" has no rest metadata; regenerate contract and pass restOperations ` +
          "(or provide explicit restUrlMap override).",
        "INVALID_ARGUMENT",
      );
    }

    if ((method === "GET" || method === "HEAD") && body.length > 0) {
      throw restArgError(field, `method ${method} cannot carry a JSON body.`);
    }

    if (meta !== undefined) {
      await this.checkPrefixDiagnostics(field, meta);
    }

    const timestamp = new Date().toISOString();
    const ctx: RequestContext = {
      field, type, variables, signal, timestamp,
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      ...(tenantId !== undefined ? { tenantId } : {}),
      ...(idempotencyKey !== undefined ? { idempotencyKey } : {}),
    };

    return this.executeHttp<T>({ url, method, headers, body }, ctx);
  }

  // V4.9.20 / v4.10.173: QueryBuilder 为 GraphQL 专属，REST 恒 fail-loud。
  async executeRawGraphQL<T>(
    _query: string,
    _sessionKey?: string,
    _bearerToken?: string,
    _options?: import("./transport.js").TkwfCallOptions,
  ): Promise<T> {
    throw new DomainClientError(
      "QueryBuilder is GraphQL-only; REST transport does not support executeRawGraphQL.",
      "INVALID_ARGUMENT",
    );
  }

  // ── V1.0.12: 外部 IdP 登录能力（P3 能力即注册——仅 RestTransport 实现；GraphQLTransport 不注册）──

  /**
   * V1.0.12: 外部 IdP 登录——对接认证中心 `POST {base}{path}/login/external/{channelType}`。
   *
   * - path 解析 = URL 单一事实源 urlMap：`urlMap["loginByExternal"] ?? DEFAULT_EXTERNAL_LOGIN_PATH`
   * - `{channelType}` 模板参数经 `encodeURIComponent` 注入 path（S2，防特殊字符路径错配）
   * - body = 参数原样透传（含 code/channel_id/state/ticket 等平台协议字段，无客户端枚举）
   * - 成功 → `ExternalLoginResult`（服务端 `TokenResponse` snake_case wire 经 `parseTokenResponse`
   *   归一为 camelCase 4 字段）；响应缺 `access_token` → `JWT_SESSION_INVALID`
   * - 沿用 BaseHttpTransport 生命周期（onRequest/signHandler/retry/onResponse/事件）
   */
  async loginByExternal(input: {
    channelType: string;
    parameters: Record<string, string>;
    callOptions?: TkwfCallOptions;
  }): Promise<ExternalLoginResult> {
    if (!input.channelType || !input.channelType.trim()) {
      // 守卫硬失败（前置校验，不送服务端）
      throw new DomainClientError(
        "External login failed: channelType must be a non-empty string.",
        "INVALID_ARGUMENT",
      );
    }
    if (!input.parameters.code && !input.parameters.ticket) {
      throw new DomainClientError(
        "External login failed: 'code' (or 'ticket' for the ticket channel) parameter is required.",
        "INVALID_ARGUMENT",
      );
    }

    const rawPath = this.urlMap?.["loginByExternal"] ?? DEFAULT_EXTERNAL_LOGIN_PATH;
    const path = rawPath.replace(/\{channelType\}/g, encodeURIComponent(input.channelType.trim()));
    const url = `${this.options.url}${path}`;

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const timestamp = new Date().toISOString();
    const ctx: RequestContext = {
      field: "loginByExternal",
      type: "mutation",
      variables: input.parameters,
      timestamp,
      ...logicalCallOptions(input.callOptions),
    };

    const result = await this.executeHttp<unknown>(
      { url, method: "POST", headers, body: JSON.stringify(input.parameters) },
      ctx,
    );
    return parseTokenResponse(result);
  }

  /**
   * V1.0.12: 外部 IdP 会话续期——`POST {base}{urlMap["refreshToken"] ?? "/api/auth/refresh"}`。
   *
   * - body = `JSON.stringify({ refresh_token })`（snake_case 单键——认证中心 `RefreshRequest`
   *   `[JsonPropertyName("refresh_token")]` 唯一 wire 契约，见 V1.11.2 BD-001）
   * - 响应同 `TokenResponse` snake_case wire，经 `parseTokenResponse` 归一为 `ExternalLoginResult`
   * - 4xx（refresh token 失效/被撤销）→ 抛 `JWT_SESSION_INVALID`（M7 错误分层：与 access 401 AUTH_EXPIRED 可区分；
   *   调用方据此决定 re-prompt 而非自动跳转）
   * - 网络失败（NETWORK_ERROR）→ 保留 externalSession（access 仍可用至过期）——S4 语义由调用方分层
   */
  async refreshToken(input: {
    refreshToken: string;
    callOptions?: TkwfCallOptions;
  }): Promise<ExternalLoginResult> {
    if (!input.refreshToken) {
      throw new DomainClientError(
        "External session refresh failed: refreshToken is required.",
        "INVALID_ARGUMENT",
      );
    }

    const path = this.urlMap?.["refreshToken"] ?? DEFAULT_REFRESH_PATH;
    const url = `${this.options.url}${path}`;

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const timestamp = new Date().toISOString();
    const ctx: RequestContext = {
      field: "refreshToken",
      type: "mutation",
      variables: { refresh_token: input.refreshToken },
      timestamp,
      ...logicalCallOptions(input.callOptions),
    };

    try {
      const result = await this.executeHttp<unknown>(
        {
          url,
          method: "POST",
          headers,
          body: JSON.stringify({ refresh_token: input.refreshToken }),
        },
        ctx,
      );
      return parseTokenResponse(result);
    } catch (err) {
      // M7/S4 错误分层（Oracle 代码审核 M4）：仅把**明确的 refresh 业务失败**归一为 JWT_SESSION_INVALID——
      // refresh token 失效/被撤销（服务端 4xx 且 body 命中 INVALID_ARGUMENT / JWT_SESSION_INVALID / AUTH_EXPIRED）。
      // 不归一：NETWORK_ERROR/CANCELLED/TIMEOUT（网络瞬态，保留会话由调用方决策）+
      // SERVER_ERROR/RATE_LIMITED（5xx/429 是服务端瞬态故障——归一为 JWT_SESSION_INVALID 会让调用方
      // （一旦 M1 修复）清会话强制重登，违反 P7 不可逆状态变更原则）。
      if (
        err instanceof DomainClientError &&
        (err.code === "JWT_SESSION_INVALID" ||
          err.code === "INVALID_ARGUMENT" ||
          err.code === "AUTH_EXPIRED")
      ) {
        throw new DomainClientError(
          "External session expired — refresh token is invalid or revoked. Please re-authenticate.",
          "JWT_SESSION_INVALID",
          err,
        );
      }
      throw err;
    }
  }

  /**
   * V1.1.0: 票据 SPA 兑现——`POST {base}{urlMap["loginByTicket"] ?? "/api/auth/login/ticket"}`。
   *
   * - body = `{ ticket, channel_id }`（snake_case wire——认证中心契约；channelId 缺省不传键）
   * - 成功 → `ExternalLoginResult`（与 loginByExternal 同 `TokenResponse` snake_case wire 归一契约）
   * - 400 `TICKET_INVALID`/`ACCOUNT_FROZEN`/`ACCOUNT_DISABLED` → 经 errorCode 透传（P0-2 闭环）可达，
   *   不按状态码硬判（400 亦可能是业务冻结/禁用）
   */
  async loginByTicket(input: {
    ticket: string;
    channelId?: string;
    callOptions?: TkwfCallOptions;
  }): Promise<ExternalLoginResult> {
    if (!input.ticket || !input.ticket.trim()) {
      throw new DomainClientError(
        "Ticket login failed: ticket must be a non-empty string.",
        "INVALID_ARGUMENT",
      );
    }

    const path = this.urlMap?.["loginByTicket"] ?? DEFAULT_LOGIN_BY_TICKET_PATH;
    const url = `${this.options.url}${path}`;
    const body: Record<string, unknown> = { ticket: input.ticket.trim() };
    if (input.channelId) body.channel_id = input.channelId;

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const timestamp = new Date().toISOString();
    const ctx: RequestContext = {
      field: "loginByTicket",
      type: "mutation",
      variables: body,
      timestamp,
      ...logicalCallOptions(input.callOptions),
    };

    const result = await this.executeHttp<unknown>(
      { url, method: "POST", headers, body: JSON.stringify(body) },
      ctx,
    );
    return parseTokenResponse(result);
  }

  /**
   * V1.1.0: 业务兑票——`POST {base}{urlMap["redeemTicket"] ?? "/api/auth/login/ticket/redeem"}`，
   * body `{ ticket }`（服务端到服务端；不建会话不发 token）。
   *
   * - 成功 → `RedeemedTicketPayload` 明文（11 字段 + extensions 原样透传）
   * - 400 `ACCOUNT_FROZEN`/`ACCOUNT_DISABLED`/`TICKET_INVALID` → errorCode 透传（400 非 403——SDK 不按状态码硬判）
   * - 票已消费：重试恒 `TICKET_INVALID`（服务端单次消费语义——调用方须引导重新取票）
   */
  async redeemTicket(input: {
    ticket: string;
    callOptions?: TkwfCallOptions;
  }): Promise<RedeemedTicketPayload> {
    if (!input.ticket || !input.ticket.trim()) {
      throw new DomainClientError(
        "Ticket redeem failed: ticket must be a non-empty string.",
        "INVALID_ARGUMENT",
      );
    }

    const path = this.urlMap?.["redeemTicket"] ?? DEFAULT_REDEEM_TICKET_PATH;
    const url = `${this.options.url}${path}`;
    const body = { ticket: input.ticket.trim() };

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const timestamp = new Date().toISOString();
    const ctx: RequestContext = {
      field: "redeemTicket",
      type: "mutation",
      variables: body,
      timestamp,
      ...logicalCallOptions(input.callOptions),
    };

    return this.executeHttp<RedeemedTicketPayload>(
      { url, method: "POST", headers, body: JSON.stringify(body) },
      ctx,
    );
  }

  /**
   * V1.1.0: 票据换令牌 PKCE——`POST {base}{urlMap["exchangeTicket"] ?? "/api/auth/ticket/exchange"}`，
   * body `{ ticket, code_verifier, app_id, state? }`（snake_case wire——认证中心契约）。
   *
   * - **codeVerifier 显式参数（P0-1）**：verifier 在签发/授权侧生成并自持（服务端存 hash）——
   *   内部生成必不匹配；调用方经 `randomCodeVerifier()` 生成后自持，换取时回传
   * - 成功 → `ExternalLoginResult`（同 `TokenResponse` snake_case wire 归一契约）；冻结/禁用 400 → errorCode 透传（票不消耗，解冻后同票可换）
   */
  async exchangeTicket(input: {
    ticket: string;
    codeVerifier: string;
    appId: string;
    state?: string;
    callOptions?: TkwfCallOptions;
  }): Promise<ExternalLoginResult> {
    if (!input.ticket || !input.ticket.trim()) {
      throw new DomainClientError(
        "Ticket exchange failed: ticket must be a non-empty string.",
        "INVALID_ARGUMENT",
      );
    }
    if (!input.codeVerifier || !input.codeVerifier.trim()) {
      throw new DomainClientError(
        "Ticket exchange failed: codeVerifier is required (generated and held at the authorize side).",
        "INVALID_ARGUMENT",
      );
    }
    if (!input.appId || !input.appId.trim()) {
      throw new DomainClientError(
        "Ticket exchange failed: appId is required.",
        "INVALID_ARGUMENT",
      );
    }

    const path = this.urlMap?.["exchangeTicket"] ?? DEFAULT_EXCHANGE_TICKET_PATH;
    const url = `${this.options.url}${path}`;
    const body: Record<string, unknown> = {
      ticket: input.ticket.trim(),
      code_verifier: input.codeVerifier.trim(),
      app_id: input.appId.trim(),
    };
    if (input.state) body.state = input.state;

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const timestamp = new Date().toISOString();
    const ctx: RequestContext = {
      field: "exchangeTicket",
      type: "mutation",
      variables: body,
      timestamp,
      ...logicalCallOptions(input.callOptions),
    };

    const result = await this.executeHttp<unknown>(
      { url, method: "POST", headers, body: JSON.stringify(body) },
      ctx,
    );
    return parseTokenResponse(result);
  }

  /**
   * V4.9.19: 将 GraphQL selection 字符串（如 "{ Id Name Amount }"）转换为
   * REST ?fields 参数值（如 "Id,Name,Amount"）。
   */
  private static selectionToFields(selection: string): string {
    return selection
      .replace(/[{}]/g, "")
      .replace(/,/g, " ")
      .split(/\s+/)
      .filter(Boolean)
      .join(",");
  }

  protected parseResponse<T>(json: unknown, _status: number): T {
    return json as T;
  }

  /**
   * V1.0.8: 从 REST 响应头提取 RPC 事件。
   *
   * `X-TKWF-Events` 携带 Base64Url(UTF-8 JSON) 编码的事件信封。
   * 全链路容忍失败（解码/解析失败一律丢弃），绝不阻断业务流。
   */
  protected extractEvents(_json: unknown, headers: Headers): RpcEventData[] | undefined {
    const raw = headers.get("X-TKWF-Events");
    if (!raw) return undefined;
    // 截断标记——4KB 预算截断后 payload 是不完整 JSON，尽力解析失败则丢弃（不阻断业务）
    if (headers.get("X-TKWF-Events-Truncated") === "true") {
      console.warn("[tkwf] RPC events truncated (4KB budget), partial parse may fail");
    }
    let decoded: string;
    try { decoded = base64UrlDecode(raw); }
    catch { return undefined; }          // 解码失败 → 丢弃，不阻断业务
    const env = parseRpcEventEnvelope(decoded); // 内部 JSON.parse try/catch → []
    return env.length ? env : undefined;
  }

  /**
   * Upload a file via multipart/form-data POST (REST capability only).
   *
   * v4.10.188 (C-1): unified TkwfCallOptions + full BaseHttpTransport lifecycle
   * (onRequest / tenant / sign / retry / timeout / cancel / error envelope / onResponse / events).
   * Breaking: options object replaces legacy positional parameters; kept credentials "include"
   * (R1 MAJOR-2: cross-origin cookie uploads must not silently regress to same-origin).
   */
  async uploadFile<T>(
    field: string,
    file: Blob,
    options: TkwfUploadOptions = {},
  ): Promise<T> {
    const fieldName = options.fieldName ?? "file";
    const urlPath = this.urlMap?.[field] ?? `${this.pathPrefix}/${field}`;
    const url = `${this.options.url}${urlPath}`;

    const formData = new FormData();
    formData.append(fieldName, file);
    if (options.extraFields) {
      for (const [key, value] of Object.entries(options.extraFields)) {
        formData.append(key, value);
      }
    }

    const headers: Record<string, string> = {};
    if (options.sessionKey) headers["X-Session-Key"] = options.sessionKey;
    if (options.bearerToken) headers["Authorization"] = `Bearer ${options.bearerToken}`;

    const timestamp = new Date().toISOString();
    const ctx: RequestContext = {
      field,
      type: "mutation",
      timestamp,
      ...logicalCallOptions(options.callOptions),
    };

    await this.checkPrefixDiagnostics(field, undefined);
    return this.executeHttp<T>(
      { url, method: "POST", headers, body: formData, credentials: "include" },
      ctx,
    );
  }
}
