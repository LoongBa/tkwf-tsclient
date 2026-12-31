# @tkwf/tsclient

TypeScript Domain 客户端 SDK，为 [TKWF](https://github.com/LoongBa/TKW.Framework) 框架设计的全功能前端客户端。
同时支持 **GraphQL**（HotChocolate 服务端）和 **REST** 两种传输协议。

> **Related repositories**: Dart/Flutter client [`LoongBa/tkwf-dart-client`](https://github.com/LoongBa/tkwf-dart-client) · ArkTS/HarmonyOS client [`LoongBa/tkwf-arkts-client`](https://github.com/LoongBa/tkwf-arkts-client) · Shared contract IR (`contract.ir.json`) is extracted by this package's `tkwf-contract` CLI; TS emitter, Dart emitter (in the Dart repo) and ArkTS emitter (`emit-arkts`) all render that same IR.
>
> **v4.10.211**: `@tkwf/tsclient` **1.11.0**（工作区版本，各仓独立发布） — REST single root / protocol independent root (ADR174): manifest v2 (`schemaVersion:2, restBasePath, modules, protocolPrefixes` observability-only), drift record drops `scope`, single basePath comparison sorted `kind→moduleKey`, new `restDiagnosticPrefix` (logical/app-relative prefix for drift comparison only, excludes deployment PathBase; falls back to `restPathPrefix`), `off|warn|strict` unchanged; shared REST fixture `rest-vectors.json` `fixtureVersion: 3` (SHA-256 `08056F0D…`, 24 files / 686 tests).
> **v4.10.188**: `@tkwf/tsclient` **1.10.0** — REST full-chain closeout: `IsBodyWrapper` wrapper body support (`{wireName: value}` ordered fields, explicit `null` when missing); **breaking** `uploadFile(field, file, options?: TkwfUploadOptions)` object signature (`fieldName/extraFields/sessionKey/bearerToken/callOptions`) routed through `BaseHttpTransport.executeHttp` (`FormData` lifecycle, `credentials:"include"` preserved); `TkwfRawResultTransport` (`rawResult: true`) + `isRawResultTransport` explicit flat-response decode for `ServiceProxy`; prefix drift diagnostics on `RestTransport`/`DomainHostClient` (`restPrefixDiagnostics` `off|warn|strict` default `warn`, `restPrefixManifestPath`, `onRestPrefixDrift`, `diffRestRouting`); shared REST fixture `rest-vectors.json` `fixtureVersion: 2` (SHA-256 `27ECDB59…`, 24 files / 682 tests).
> **v4.10.185**: `@tkwf/tsclient` **1.9.0** — host convenience methods (`loginAs/loginBySms/loginByContext/loginSecure/registerSecure/loginByTicket/redeemTicket/exchangeTicket/loginByExternal/refreshJwt/logout/ping/issueChaptcha/sendSmsCode/loginBySmsCode/query/mutate`) accept trailing `TkwfCallOptions` (login-specific `crypto/iterations/onProgress` stay separate; compound `loginSecure`/`registerSecure` use a derived deadline budget covering PBKDF2/HMAC/submit); `RestTransport` capability API `signal?` → `callOptions?`; `RestTransport` consumes IR `subDomain/subDomainRoutePrefix` (active only when `subDomain` non-empty; route prefix overrides, never concatenates); shared fixture `fixtureVersion: 6` with `hostCallOptions` cases; error-codes constant adds `INVALID_ARGUMENT` (17 codes). **Breaking**: bare `AbortSignal` positional calls on host methods must move to `TkwfCallOptions` (`{ signal }` object shape stays structurally compatible).
> **v4.10.184**: `@tkwf/tsclient` **1.8.0** — scalar registry single-source + completeness fail-loud: `UnsignedByte` → TS `number` / wire `number` (same family as `Byte`/`Short`); `schema-parser` parses `ScalarTypeDefinition`; `extract` fails loud when a schema-declared scalar is neither in the default registry nor explicitly mapped via `config.scalars` (and on references to undefined types/scalars); `emit-ts` fails loud on unresolved IR type/scalar references instead of emitting undefined TS identifiers; `Any`/`Url` fields now report `isScalar:true` (expected diff: IR `isScalar` + `GraphQL_Api.md` rendering); **VEntity auto grouping**: `queryableEntities[].resolverField` and `<Entity>_aggregate` are grouped under the entity name automatically (`groupOverrides` remains an optional explicit override); **public `./cli` subpath** exports `runCli` (programmatic invocation; bin `tkwf-contract` also available) — do NOT deep-import `dist/...` internal files. **Breaking**: IR `scalarWires` gains `UnsignedByte` (IR that contains `scalarWires` but lacks the `UnsignedByte` key fails loud at emit — re-extract with 1.8.0 and regenerate generated files; pre-v4.10.180 IR without `scalarWires` still falls back to the default table; removing `groupOverrides` changes `contractHash` only, business fields unchanged).
>
> **v4.10.174**: `@tkwf/tsclient` **1.5.0** — REST metadata consumption from contract IR: generated `restOperations` (`TkwfRestOperationMeta`) drives `RestTransport` (method/route placeholders/module prefix/bindings); new `restOperations` + `restModulePrefixes` options on `RestTransport`/`DomainHostClient`; **breaking**: missing REST metadata now fails loud `INVALID_ARGUMENT` (no implicit `{pathPrefix}/{field}` fallback), `explicitBodyQueries`/`restExplicitBodyQueries` removed (GET/HEAD + non-empty body fails loud; fetch rejects GET bodies), `IsBodyWrapper=true` and multi-Body fail loud; explicit `urlMap` escape hatch still kept (meta path override still uses meta method/bindings/Query; legacy no-meta escape keeps old behavior). Dart manifest gains `restOperations`, ArkTS manifest gains structured `restOperations`; Dart/ArkTS runtimes stay fail-loud.
>
> **v4.10.173**: `@tkwf/tsclient` **1.4.0** — unified per-call `TkwfCallOptions` (`signal` / `timeoutMs` / `tenantId` 三态 / `idempotencyKey` + TS `selection`/`variableTypes` 超集)。`ServiceProxy` 第二参数与生成服务接口 `options?: TkwfCallOptions`；`QueryBuilder` 终态方法（`toListAsync`/`toPageAsync`/`countAsync`/`toAggregateAsync`）增 `options?`；**破坏性**：`Transport.executeRawGraphQL` 位置 `signal` 已删除，签名改为 `(query, sessionKey?, bearerToken?, options?)`（`@tkwf/tsclient-mock` 同步 1.5.0）；`RpcQueryKey` 在调用级 `tenantId` 覆盖时追加租户段；`cross-sdk-vectors.json` `fixtureVersion: 3`。
>
> **v4.10.181**: `@tkwf/tsclient` **1.7.0** — DTO type-interface Decimal fields (including Decimal lists) now emit a preceding single-line `/** @tkwf/decimal */` marker for `@tkwf/tsclient-mock` exact metadata (Args interfaces are not marked; generated types stay `string`); new zero-relative-dependency `./decimal-pattern` subpath exports `GRAPHQL_DECIMAL_LITERAL_PATTERN` (also exported from the main entry) and is shared with the mock zod validator; `@tkwf/tsclient-mock` **1.7.0** consumes `kind:"decimal"` and deletes field-name heuristics (upgrade both together and regenerate both `ts-client.g.ts` + `ts-client.mock.g.ts`).
>
> **v4.10.180**: `@tkwf/tsclient` **1.6.0** — Decimal 标量单源化（ADR162）：IR 新增 `scalarWires`（固定全量标量线形态映射）与 `operatorFamily:"decimal"`；`Decimal` 映射由 `number`→**`string`**（DTO/操作参数一致），QueryBuilder 新增 `DecimalFieldOperators<TFields>`（`eq/neq/gt/gte/lt/lte/in/nin/isNull/isNotNull`，入参十进制字符串，构造期 GraphQL 数字语法校验并包装 `GraphQLRawLiteral("decimal", ...)` 输出无引号 token，如 `amount: { gt: 100 }`）；`createDecimalOps` 导出；emitter 按 `scalarWires` 校验字段 `operatorFamily`（不一致 fail-loud）且拒绝 `config.scalars.Decimal` 非 `string`；`cross-sdk-vectors.json` 升 `fixtureVersion:5`（`decimalFields:["amount"]`、`amount gt "100"`、非法 `"12."` → `INVALID_ARGUMENT`、响应 `amount:"12.5"`）。**破坏性**：Decimal 由 number→string、Decimal 字段操作符由 `NumberFieldOperators` 改为 `DecimalFieldOperators`（重跑 codegen 并按新类型迁移）。
>
> **v4.10.179**: `@tkwf/tsclient` **1.5.1** — enum filter literal compliance: generated enum fields use `EnumFieldOperators<TFields>` with `"@tkwf/enum"` proxy metadata; `eq/neq/in/nin` validate GraphQL Name at `where()` predicate construction and compile to bare (unquoted) GraphQL tokens via `GraphQLRawLiteral`; invalid names and unknown `GraphQLRawLiteral.kind` fail loud `INVALID_ARGUMENT` (construction / `formatScalar` second validation); plain string fields stay quoted. **Breaking**: enum field operators narrowed to `EnumFieldOperators` (`contains/startsWith/endsWith/ncontains/nstartsWith/nendsWith` removed — regenerate codegen; old calls on enum fields fail to compile). `cross-sdk-vectors.json` `fixtureVersion: 4` (`enumFields: ["status"]`, bare enum in-list / invalid-name / string-stays-quoted cases).

---

## 安装

```json
// package.json
{
  "dependencies": {
    "@tkwf/tsclient": "^1.0.0"
  }
}
```

### 公开入口（v4.10.184）

| 入口 | 用途 |
|---|---|
| `@tkwf/tsclient` | 运行时 SDK（`Tkwf`、Transport、QueryBuilder 等） |
| `@tkwf/tsclient/codegen` | 共享 IR 抽取/发射 API（`extractContractIR`、`renderTsClient`、`renderGraphQLApiDoc`、`renderArktsContract` 等） |
| `@tkwf/tsclient/cli` | 契约 CLI 程序化入口（`runCli([...])`） |
| `tkwf-contract`（bin） | 契约 CLI 命令行入口（`npx tkwf-contract extract/emit/...`） |
| `@tkwf/tsclient/decimal-pattern` | Decimal 字面量正则单源（mock zod 共用） |

> 消费方脚本请只通过以上公开入口调用；**禁止**解析 `node_modules/@tkwf/tsclient/dist/...` 内部路径（不属 `exports` 公开面，随版本可变动）。

## 快速开始

### 1. 全局配置（应用入口）

把 `Tkwf.configure()` 放在应用入口文件（如 `main.tsx`、`app.ts`、`layout.tsx`），**只配置一次**：

```typescript
import { Tkwf } from "@tkwf/tsclient";

// 应用入口（如 main.tsx）
Tkwf.configure("default", {
  endpoint: "/graphql",
  storage: localStorage,          // ← 会话持久化方式（见下文 §1.2）
  onUnauthorized: () => { window.location.href = "/login"; },
  onGlobalError: (err) => { showToast(err.message); },
  onSign: (ctx) => ({ "X-Signature": computeSignature(ctx.body, ctx.timestamp) }),
  onPong: { intervalMinutes: 5, handler: (status) => {
    if (!status.isAuthenticated) redirectToLogin();
  }},
});

// 多场景支持（如不同商户隔离）
Tkwf.configure("merchant-a", {
  endpoint: "/merchant-a/graphql",
  storage: sessionStorage,
  onUnauthorized: () => { window.location.href = "/merchant/login"; },
});
```

#### 1.1 会话生命周期

```
login() → 服务端返回 sessionKey → 自动持久化到 storage → 页面刷新
  → GetUser() 从 storage 恢复 sessionKey → 正常调用 API
  → logout() → 清除 storage 中的 sessionKey
```

#### 1.2 会话持久化方式（storage）

| 选项 | 说明 | 适用场景 |
|------|------|---------|
| `sessionStorage`（默认） | 关闭 tab 后 session 自动清除 | 安全要求较高的场景 |
| `localStorage` | 关闭浏览器后 session 仍保留 | 需要保持登录状态 |
| **自定义 Storage** | 实现 `{ getItem, setItem, removeItem }` | 从 cookie 读取、加密存储等 |

> **JWT 外部 IdP 会话（v1.0.12+）**：默认建议 `sessionStorage`。外部 IdP 登录产生
> access（2h）+ refresh（30d rotation）JWT 对；若用 `localStorage` 持久化，需自行评估 XSS
> 暴露风险——**Bearer 凭据被窃取即 30 天有效**，与可单点吊销的 sessionKey 根本不同（见"外部 IdP 登录"）。

**自定义 Storage 示例**（从 cookie 读写 sessionKey）：

```typescript
import { Tkwf } from "@tkwf/tsclient";

function getCookie(name: string): string | null {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

function setCookie(name: string, value: string) {
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=86400`;
}

function removeCookie(name: string) {
  document.cookie = `${name}=; path=/; max-age=0`;
}

const cookieStorage: Storage = {
  getItem: (key) => getCookie(key),
  setItem: (key, value) => setCookie(key, value),
  removeItem: (key) => removeCookie(key),
  get length() { return document.cookie.split(";").length; },
  key: (index) => document.cookie.split(";")[index]?.split("=")[0]?.trim() ?? null,
  clear: () => { /* 按需实现 */ },
};

Tkwf.configure("default", {
  endpoint: "/graphql",
  storage: cookieStorage,  // ← 使用 cookie 持久化 sessionKey
  // ...
});
```

### 2. 页面中使用

配置完成后，**任何页面或组件**中直接使用 `Tkwf.User` 或 `Tkwf.Guest`：

```typescript
// 认证用户 —— 预先验证身份，无本地 session 时触发 onUnauthorized
const profile = await Tkwf.User.Use<UserInfoService>().getMyProfile();

// 游客 —— 不预先验证，直接调用，是否允许由服务端裁决
const products = await Tkwf.Guest.Use<IPublicApi>().getProducts();

// 多场景切换
const user = Tkwf.GetUser("merchant-a");
const data = await user.Use<IMerchantApi>().getList({ page: 1 });

// 链式回调（onSuccess / onError）
Tkwf.User.Use<UserInfoService>()
  .getMyProfile()
  .onSuccess((data) => setProfile(data))
  .onError((err) => toast(err.message));

// 查询构建器
const orders = await Tkwf.User.Query<OrderEntity>("Order")
  .where(o => o.status.eq("Paid"))
  .toArray();
```

### 3. 完整登录流程

```typescript
import { Tkwf } from "@tkwf/tsclient";

// 登录页
async function handleLogin(userName: string, password: string) {
  const guest = Tkwf.Guest;                          // 游客身份
  const payload = await guest.loginAs(userName, password);
  // 成功后，sessionKey 自动持久化到 storage（由 SDK 内部完成）
  // 后续页面刷新后，Tkwf.User.Use<>() 会自动恢复会话
}

// 其他页面
async function loadProfile() {
  // Tkwf.User 内部自动从 storage 恢复 sessionKey
  // 无 sessionKey 时触发 onUnauthorized（跳转登录页）
  const profile = await Tkwf.User.Use<UserInfoService>().getMyProfile();
}

// 注销
async function handleLogout() {
  const user = Tkwf.User;
  await user.Use<IApi>().logout({ broadcast: true });
  // sessionKey 已清除，再次访问 Tkwf.User 会触发 onUnauthorized
}
```

---

## 进阶用法

### GraphQL 模式（默认）

```typescript
import { DomainHostClient } from "@tkwf/tsclient";

const host = DomainHostClient.init("my-app", {
  endpoint: "/graphql",
});

const user = host.GetGuest();
const data = await user.query("getProducts", { page: 1 });
```

### REST 模式

```typescript
const host = DomainHostClient.init("my-app", {
  endpoint: "http://localhost:5000",   // 后端 base URL
  transportType: "rest",               // 切换为 REST 协议
  restPathPrefix: "/api",              // 基础路径前缀，默认 "/api"
  // v4.10.211: 仅用于前缀漂移比较的逻辑前缀（app 相对，不含部署 PathBase 如 /m/{mid}）；未设回退 restPathPrefix
  restDiagnosticPrefix: "/api",
  // v4.10.174: 契约 IR 生成的 REST 操作元数据（唯一权威源；无元数据默认 fail-loud）
  restOperations: restOperations,      // import { restOperations } from "./contract/ts-client.g";
  // 可选：运行期模块前缀覆盖（空串清除前缀；对齐 TKWF:Api:Modules:{Key}:Prefix）
  restModulePrefixes: { AuthCenter: "auth" },
});
```

#### REST 路由规则（v4.10.188 / ADR165；v4.10.174 / ADR159 基础）

REST 请求完全由契约 IR 的 `operations[].rest` 元数据驱动（三端 emitter 输出，TS 生成常量 `restOperations`）：

- HTTP 方法来自 `meta.method`（封闭集 `GET/POST/PUT/PATCH/DELETE`）
- 路径占位符来自 `Route` 绑定：`{name}` / `{name:int}` / `{name?}` / `{*path}` / `{name=fallback}`，值经 `encodeURIComponent`
- `Query` 绑定按声明序追加查询串（`null`/`undefined` 跳过，键不编码，值编码）
- `Body` 绑定取单参数值 JSON 序列化（`GET/HEAD` 带非空 body → `INVALID_ARGUMENT`；`IsBodyWrapper=true` 或多 `Body` → `INVALID_ARGUMENT`）
- 前缀 = `restModulePrefixes[moduleKey] ?? moduleDefaultPrefix`；`subDomain/subDomainRoutePrefix` 自 v4.10.185 起参与路径拼接（仅 `subDomain` 非空生效；`subDomainRoutePrefix` 非空覆盖 `subDomain`（`TrimStart('/')`），非交替回退；完整路径 `{url}/{pathPrefix}/{modulePrefix}/{effectiveSubDomain?}/{route}`，空段省略）
- 无元数据且无显式逃逸 → `INVALID_ARGUMENT`（错误消息含 `restOperations` 迁移提示）；`selection` 不映射 `?fields`（REST 不做字段投影）
- `restUrlMap` 覆盖路径（宿主根路径，不叠前缀），但仍使用 meta method/bindings/Query 与占位符替换；无 meta 的 `restUrlMap` 为显式 legacy 逃逸口
- 内置 `auth/sms/*` 短信门禁端点保留固定 POST 约定（SDK 内置能力，非契约操作）

```typescript
// 查询 → GET  http://localhost:5000/api/users?page=1（元数据声明 page Query 绑定）
const data = await user.query("users", { page: 1 });

// 变更 → POST http://localhost:5000/api/users（Body 绑定 input）
const result = await user.mutate("createUser", { input: { name: "test" } });
```

显式路径覆盖（`restUrlMap`）仍按 meta 占位符/Query 执行：

```typescript
const host = DomainHostClient.init("my-app", {
  endpoint: "http://localhost:5000",
  transportType: "rest",
  restOperations,
  restUrlMap: {
    getUsers:        "/api/v2/merchant/users",
    loginByPassword: "/api/v2/auth/login",
  },
});
```

> ⚠️ **迁移（v4.10.174 破坏性）**：旧版 `restExplicitBodyQueries`/`explicitBodyQueries` 已删除——真实
> 浏览器/Node fetch 禁止 GET/HEAD 携带 body（旧旋钮实际不可用）。GET+Body 端点须改走 GraphQL 通道或
> 调整服务端路由；无 `restOperations` 的旧约定路由不再自动推导。

---

## 使用方法

### 登录与认证

```typescript
// 使用 Tkwf.Guest 登录（已全局配置，无需重复 init）
const guest = Tkwf.Guest;

// 密码登录
const payload = await guest.loginAs("admin", "password123");
// 成功后 sessionKey 自动持久化到 storage

// 短信验证码登录
const smsPayload = await guest.loginBySms("13800138000", "123456");

// 统一上下文登录（支持多种认证方式）
const ctxPayload = await guest.loginByContext("admin", "credential", {
  authType: "Password",    // Password | Sms | QrCode | Token
  loginFrom: "PcWeb",
  deviceId: "device-xxx",
});
```

### 外部 IdP 登录（V1.0.12）

对接认证中心（`TKWF.Ext.AuthCenter`）`POST {prefix}/login/external/{channelType}` 端点族，
支持微信静默认证（snsapi_base）/ 事件取 OpenId（ticket）等外部身份提供方登录。外部 IdP 登录
产物是 **JWT 会话**（认证中心 `TokenResponse` wire 为 snake_case：`access_token`/`refresh_token`/
`token_type`/`expires_in`，SDK 在 `RestTransport` 边界归一为 `ExternalLoginResult` 的 camelCase
4 字段 `accessToken`/`refreshToken`/`tokenType`/`expiresIn`；refresh 请求体单键 `refresh_token`），
与 GraphQL 登录的 `sessionKey` 会话**独立并存、互不隐式转换**（两形态至多一个激活；`restore()` 按字段存在性识别）。
> 边界：经通用 `execute`/`urlMap` 直连 AuthCenter 其他登录端点（`/login/sms`、`/login/password`）不在
> 本归一化范围（它们不经 `ExternalLoginResult` 能力方法）。`onResponse` 钩子观察到的是服务端原始 wire
> 响应体（snake_case），归一仅作用于能力方法返回值。

```typescript
import { Tkwf, RestTransport, resolveOAuthCallback } from "@tkwf/tsclient";

// ① 解析微信 OAuth 回调（redirectUri?code=...&state=...）——纯工具，导航编排归消费端
const cb = resolveOAuthCallback(window.location.href);   // { code?, state?, error?, errorDescription? }

// ② 外部 IdP 登录（Guest 语义）——成功即落 JWT 会话并持久化
const guest = Tkwf.Guest;
const session = await guest.loginByExternal("wechat_oauth", {
  code: cb.code!,          // 平台协议字段原样透传（code / channel_id / state / ticket…）
  channel_id: "wx-xxx",
  state: cb.state,
});
// session = { accessToken, refreshToken, tokenType, expiresIn }（严格 4 字段）

// ③ 会话恢复：Tkwf.User 内部识别 JWT 会话 → 请求自动携带 Authorization: Bearer
// ④ 显式续期（P5 显式，不做自动隐式 refresh）
try {
  await Tkwf.User.refreshJwt();              // 成功 → 更新会话持久化
} catch (err) {
  // JWT_SESSION_INVALID → refresh 已失效，需重新登录；AUTH_EXPIRED → access 过期可续
}
```

**通道配置（GraphQL 主传输下）**：`loginByExternal`/`refreshJwt` 走 REST 通道。REST 主传输
（`transportType: "rest"`）自动可用；GraphQL 主传输下需注入专用 REST 通道：

```typescript
Tkwf.configure("default", {
  endpoint: "/graphql",
  transportType: "graphql",
  // 外部 IdP 登录专用 REST 通道（认证中心基址 + 路径映射；URL 唯一解析源 = urlMap）
  externalLoginTransport: new RestTransport({
    url: "http://auth-center:5000",              // 认证中心 base
    pathPrefix: "/api/auth",                     // AuthCenter RoutePrefix 默认
    // 默认路径：loginByExternal=/api/auth/login/external/{channelType}，refreshToken=/api/auth/refresh
    // 消费方按实际 RoutePrefix 覆盖：
    urlMap: {
      loginByExternal: "/api/auth/login/external/{channelType}",
      refreshToken: "/api/auth/refresh",
    },
  }),
});
```

> ⚠️ **Federation RoutePrefix 拼写**：微信授权发起（authorize）与 OAuth 回调属 Federation 扩展，
> RoutePrefix 默认 **`/feberation`**（服务端既有拼写，非 `/federation`）：`POST /feberation/authorize/start`
> 返回 `{ authorize_url, state }`（snake_case 匿名对象）供消费端 302 跳转；回调为
> `GET /feberation/{platformId}/oauth[/{channelId}]/callback`（302 回跳）。本 SDK 不封装 authorize
> 发起（P2 服务端权威；归消费端/未来迭代）。
>
> ⚠️ **错误语义分层**：access 过期（401）→ `AUTH_EXPIRED`（refresh 可能仍有效，可调 `refreshJwt()`
> 续期）；refresh 失效（4xx）→ `JWT_SESSION_INVALID`（需重新登录，SDK 已清会话）。

### 短信门禁流（SmsCode+Captcha，V1.1.0）

对接 SmsCode/Captcha 扩展的短信门禁流（DMP 商户域三端点）——**wire 键 `chaptcha` 与 captchaToken
`"{challengeId}:{answer}"` 拼装由 SDK 单点保证**（消费方零拼写陷阱）：

```typescript
const guest = Tkwf.Guest;

// ① 取 CAPTCHA 题（payload 图形码交由前端渲染）
const chaptcha = await guest.issueChaptcha();                 // { challengeId, payload, ttlSeconds }
// ② 发送短信码（组串内化：内部拼 "{challengeId}:{answer}"，wire 键 chaptcha）
const sent = await guest.sendSmsCode(mobile, chaptcha.challengeId, userAnswer);  // { sent, retryAfterSeconds }
//    429 → err.code = "RATE_LIMITED" 且 err.retryAfterSeconds 可驱动倒计时
// ③ 验证码登录——泛型返回（DMP IdentitySession 属消费方契约，SDK 不持久化、不建会话）
const session = await guest.loginBySmsCode<IdentitySession>(mobile, smsCode);
```

> 三端点默认 `/api/auth/sms/*`（REST 路径前缀映射）；DMP 形态 `/m/{mid}/api/auth/sms/*`
> 经 `restUrlMap` 覆盖（如 `urlMap: { "auth/sms/send-code": "/m/123/api/auth/sms/send-code" }`）。
> **仅 REST 传输可用**（GraphQL 下抛 `EXTERNAL_LOGIN_FAILED`——fail-closed 拒绝）。

### 票据族（V1.1.0）

```typescript
// 票据 SPA 兑现（事件免登落地页）：成功建 JWT 会话（与外部 IdP 登录同形态）
const t = await Tkwf.Guest.loginByTicket(ticket, channelId?);
//    400 TICKET_INVALID（统一判因，无 EXPIRED/USED 细分）/ ACCOUNT_FROZEN → 经 errorCode 透传可达

// 业务兑票（服务端到服务端）：不建会话不发 token，返 FederatedTicketPayload 明文
const payload = await Tkwf.Guest.redeemTicket(ticket);
//    冻结/禁用 → 400 ACCOUNT_FROZEN / ACCOUNT_DISABLED（**非 403**——按 errorCode 分支而非状态码）

// 票据换令牌 PKCE：verifier 显式回传——签发/授权侧 randomCodeVerifier() 生成并自持
import { randomCodeVerifier } from "@tkwf/tsclient";
const verifier = randomCodeVerifier();                        // RFC 7636 unreserved 43 位
const session = await Tkwf.Guest.exchangeTicket(ticket, verifier, appId, state?);
```

> 票据族走 REST 能力通道（默认 `/api/auth/login/ticket`、`/api/auth/login/ticket/redeem`、
> `/api/auth/ticket/exchange`，均可经 `urlMap` 覆盖）；仅 REST 传输可用。

### 使用 `Use()` 调用 API（推荐）

`Use()` 返回一个 Proxy，方法名自动映射到 GraphQL field 或 REST 端点。支持 `await`。

```typescript
interface IApi {
  getUser(args: { id: number }): Promise<{ id: number; name: string }>;
  createUser(args: { name: string; email: string }): Promise<{ id: number }>;
}

const api = user.Use<IApi>();

const userData = await api.getUser({ id: 1 });
const newUser = await api.createUser({ name: "Alice", email: "alice@test.com" });
```

**方法名 → 操作类型映射规则：**

> ⚠️ **V1.0.11（G16 根治）起：该前缀启发式映射已废弃（deprecated）**——SDK 判定已被权威 `operationKinds` 映射取代。仅作为未接线 operationKinds 的向后兼容兜底保留，命中时触发单次 `console.warn` 告警（可经 `suppressHeuristicWarning: true` 静默）。

| 前缀 | 操作类型 |
|------|----------|
| `create*`, `update*`, `delete*`, `add*`, `remove*` | mutation |
| `lock*`, `unlock*`, `reset*` | mutation |
| 其他 | query |

**权威操作类型映射（`operationKinds`，V1.0.11 G16 根治）：**

服务端 SG 把 `Xxx_ExecuteAsync` 判为**非 mutation**（Query 根），而前缀启发式会把 `remove*/create*` 误判为 mutation → 发送 `mutation { removeBuddy_Execute }` → HTTP 400。根治方式：codegen **在生成期**从 schema 根类型权威产出 `operationKinds` 单映射（`{ field: 'query' | 'mutation' }`），SDK 运行时**纯读取零猜测**——判定顺序：`operationKinds` 命中 → `explicitMutations` 兜底 → 前缀启发式（废弃）。

```typescript
import { operationKinds, operationSelection, operationVariableTypes } from "./ts-client.g";

Tkwf.configure("default", {
  endpoint: "/graphql",
  operationKinds,                            // ← V1.0.11：权威操作类型映射（codegen 产物）
  selectionMap: operationSelection,          // 既有同源配置
  variableTypesMap: operationVariableTypes,  // 既有同源配置（V1.0.10）
});
```

`operationKinds` / `operationSelection` / `operationVariableTypes` 由共享 IR emitter 生成（ADR150）：

- 契约源：框架导出的 `.TKWF/{域}/{schema.graphql,api-contract.json,error-codes.json}` + 消费方 `tkwf-codegen.json`；
- `tkwf-contract extract ... --out .TKWF/{域}/contract.ir.json`（共享抽取器，复合 `contractHash`）；
- `tkwf-contract emit --ir .TKWF/{域}/contract.ir.json --out src/gql/ts-client.g.ts --doc-out .TKWF/{域}/GraphQL_Api.md [--check]`（IR 渲染，`--check` 逐字节门禁）；
- `tkwf-contract error-codes --error-codes contracts/error-codes.json --out src/generated/error-codes.ts [--check]`（错误码单源生成，`clientOnly` 不进 `SERVER_CODE_MAP`）；
- `tkwf-contract emit-arkts --ir .TKWF/{域}/contract.ir.json --out <dir> [--check]`（共享 IR → ArkTS 契约 9 文件：`enums/models/inputs/operations/services/query_builders/api/manifest/Index.ets`；目录逐字节门禁 + 只清带本生成器 marker 过期文件；不读 `--config`）；
- `tkwf-contract emit-arkts-error-codes --error-codes contracts/error-codes.json --out <file> [--check]`（ArkTS `TkwfServerErrorCodes` 生成，`clientOnly` 不进 `serverCodeMap`）。

**消费方开放业务码（v4.10.172）**：`tkwf-codegen.json` 的 `errorCodes` 声明须为 `SCREAMING_SNAKE_CASE`（长度 ≤128、唯一，且不得与框架 16 码或客户端规范码 `AUTH_EXPIRED/SERVER_ERROR/TIMEOUT/CANCELLED/RATE_LIMITED/UNKNOWN/INVALID_ARGUMENT/EXTERNAL_LOGIN_FAILED/JWT_SESSION_INVALID` 冲突）；非字符串/空白/非法/重复/冲突由 `extract` fail-loud，源 `error-codes.json` 内部 `name`/`code` 重复亦在 `extract` fail-loud。声明非空时 `emit` 在 `ts-client.g.ts` 输出 `ContractErrorCodes`（PascalCase 属性、code ASCII 升序、值类型 `string`，如 `ContractErrorCodes.RoleDenied`）；派生名冲突/顶层符号冲突 fail-loud；未声明时不输出（parity 测试以 SHA-256 冻结基线锁定既有产物字节不变）。`cross-sdk-vectors.json` 自 v4.10.172 起新增 `events`/`retry` 向量（三端字节一致）；当前为 `fixtureVersion: 4`（v4.10.179：`queryBuilder.enumFields` 与枚举字面量用例，详见上文「QueryBuilder 枚举过滤字面量」）。

消费端 `scripts/gen-ts-client.ts` 应是薄封装；`operationKinds` 等直接从 `ts-client.g.ts` 导入展开，不再手写派生。旧 `src/codegen` 深链与 `graphql-api-doc.ts` 已移除。

**GraphQL 变量类型声明（`variableTypesMap`，V1.0.10）：**

Use<T>() 调用带复杂 DTO 入参（对象/列表）的命名操作时，SDK 无法自动推断其 GraphQL 输入类型（`inferGraphQLType` 对 object 只能退回 `JSON`），后端 HotChocolate 会报 400（`The variable ... is not compatible with the type of the current location`）。需通过 `variableTypesMap` 显式声明每个操作的变量类型，配置同 `selectionMap`——由 codegen 生成（消费端 g.ts 生成器调用 `buildVariableTypesMap(parsed)` 产 `operationVariableTypes`），逐级透传到 ServiceProxy：

```typescript
Tkwf.configure("default", {
  endpoint: "/graphql",
  // selectionMap 同源生成（codegen）：{ field: { varName: "GraphQLType!" } }
  variableTypesMap: {
    rankings_Execute: { request: "GetRankingsReqDtoInput!" },
    // ...
  },
});
```

亦可在调用点以 `args[1]` options 覆盖（与 `signal`/`selection` 同模式）：

```typescript
await api.rankings_Execute(
  { request: { page: 1 } },
  { variableTypes: { request: "GetRankingsReqDtoInput!" } },  // 逐调用覆盖（codegen 默认已足够，非预期用法）
);
```

未配置时行为与旧版完全一致（object 入参推断为 `JSON`）。

### 调用级选项 `TkwfCallOptions`（v4.10.173）

```typescript
import { Tkwf, type TkwfCallOptions } from "@tkwf/tsclient";

const options: TkwfCallOptions = {
  signal: controller.signal,       // 调用方取消（first-wins with timeoutMs）
  timeoutMs: 5000,                 // 有限正数；覆盖发送+重试+退避；超时 → TIMEOUT（不重试）
  tenantId: "42",                  // 三态：undefined 继承 host/provider；null/空白抑制；值 trim 后发送
  idempotencyKey: "order-123",     // 仅 mutation 重试资格（需 retryMutations=true）；不注入 wire 变量
  // selection / variableTypes 为 TS codegen 扩展（跨端逻辑字段仅 4 个）
};

await Tkwf.User.Use<IOrdersApi>().createOrder({ input }, options);
await Tkwf.User.Query<Order>("Order").toListAsync({ timeoutMs: 5000, tenantId: null });
```

- `timeoutMs` 非正/非有限/非数字 → `INVALID_ARGUMENT`（在任何 I/O/预取消前）；调用级 `timeoutMs` 与调用方取消同时发生时 **first-wins**；非法取消 reason（含 `"timeout"`）仍为 `CANCELLED`，仅内部超时映射 `TIMEOUT`。
- 租户优先级：调用级 > provider > host 静态；`RpcQueryKey` 仅在调用级 `tenantId` 指定时追加 tenant 段（环境级租户须按会话固定，运行期修改 host 租户需手动 `clearSession`）。
- 宿主便捷方法（`DomainClientUser.loginByPassword` 等）保留既有 `signal` 参数，本轮无 `timeoutMs/tenantId` 选项；`AbortSignal.timeout()` 属调用方取消，映射 `CANCELLED` 而非 `TIMEOUT`。
- `createRpcQueryFn` 透传 `RpcQueryOptions.callOptions`（逻辑四字段，`selection`/`variableTypes` 保持顶层单源），`ctx.signal` 与 `callOptions.signal` 任一取消即取消（cleanup 在 finally）。

### QueryBuilder 枚举过滤字面量（v4.10.179）

```typescript
// 生成契约中枚举字段操作符为 EnumFieldOperators<XFields>（meta 标记 "@tkwf/enum"）
const query = await Tkwf.User.Query<Order>("Order")
  .where(o => o.status.eq("Active"))
  .where(o => o.status.in(["Active", "Pending"]))
  .toListAsync();
// 编译：where: { status: { eq: Active } } / where: { status: { in: [Active, Pending] } }（无引号）
```

- 枚举字段 `eq/neq/in/nin` 将值包装为 `GraphQLRawLiteral("enum", value)` 并输出**无引号** GraphQL 标识符；值在 **`where()` 回调构造谓词阶段**按 GraphQL Name `^[_A-Za-z][_0-9A-Za-z]*$` 校验，非法（如 `"Bad-Name"`、`"1Active"`、空串）立即抛 `DomainClientError`（`code: "INVALID_ARGUMENT"`，消息含 `invalid GraphQL enum literal`），不等编译/发送；`formatScalar` 保留同规则二次校验，`GraphQLRawLiteral` 未知 `kind` 直接 `INVALID_ARGUMENT`（不落 `String(value)` 兜底）。
- 普通 `String` 字段不受影响：`userName.eq("Active")` 仍输出 `userName: { eq: "Active" }`（带引号）；仅显式枚举字段走裸字面量。
- **破坏性（重跑 codegen 后生效）**：枚举字段操作符由 `StringFieldOperators` 收窄为 `EnumFieldOperators<TFields>`（仅 `eq/neq/in/nin/isNull/isNotNull`）；旧代码若在枚举字段调用 `contains/startsWith/endsWith/ncontains/nstartsWith/nendsWith` 将编译失败（这些操作符对枚举无服务端语义）。请重新生成契约并修正此类调用。
- 导出：`@tkwf/tsclient` 导出 `EnumFieldOperators`（type）、`DecimalFieldOperators`（type）、`GraphQLRawLiteral`、`GraphQLRawLiteralKind`、`createEnumOps`、`createDecimalOps`、`ENUM_META_TYPE`（`"@tkwf/enum"`）、`GRAPHQL_DECIMAL_LITERAL_PATTERN`；v4.10.181 另提供 `@tkwf/tsclient/decimal-pattern` 子路径导出同名的零相对依赖正则常量（主包导出同名）。`GraphQLRawLiteral.kind` 支持 `"enum"` / `"decimal"`；Decimal 字面量在 `GraphQLRawLiteral` 与 `formatScalar` 二次校验中使用 GraphQL 数字语法 `^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$`（拒绝 `.5`/`12.`/`+1`/前导零）。
- 共享夹具 `cross-sdk-vectors.json` 自 v4.10.185 起为 `fixtureVersion: 6`（v4.10.180–184 为 5）：`queryBuilder.enumFields: ["status"]`、`decimalFields: ["amount"]`；`full chain`/`count mode` 期望 `status: { eq: Active }`；新增 `enum in list`、非法枚举名、Decimal `gt "100"` → `amount: { gt: 100 }`、非法 Decimal `"12."` → `INVALID_ARGUMENT`、普通字符串仍引号用例；v6 新增 `hostCallOptions` 9 条（三端宿主便捷方法 CallOptions 向量）；三端副本保持字节一致。
- Decimal DTO 类型为 `string`，服务端 `TkwfDecimalType` 输出 JSON 字符串；REST 通道也统一字符串（`TkwfDecimalJsonConverter`）。

### 从存储恢复会话（`GetUser`）

```typescript
// Tkwf.User 内部自动从 storage 恢复 sessionKey
// 无 sessionKey 时触发 onUnauthorized 并抛 AUTH_REQUIRED
try {
  const api = Tkwf.User.Use<IApi>();
  const data = await api.getUser({ id: 1 });
} catch (err) {
  if (err instanceof DomainClientError && err.code === "AUTH_REQUIRED") {
    // 未登录，引导到登录页（onUnauthorized 已触发）
  }
}
```

### 请求签名

在 `Tkwf.configure()` 中通过 `onSign` 配置：

```typescript
Tkwf.configure("default", {
  endpoint: "/graphql",
  onSign: ({ url, method, headers, body, timestamp }) => {
    const signature = computeSignature(body, timestamp);
    return { "X-Signature": signature, "X-Timestamp": timestamp };
  },
});
```

### 全局错误处理

在 `Tkwf.configure()` 中通过 `onGlobalError` 配置：

```typescript
Tkwf.configure("default", {
  endpoint: "/graphql",
  onGlobalError: (error) => {
    console.error(`[${error.code}] ${error.message}`);
  },
});
```

### 心跳检测

在 `Tkwf.configure()` 中通过 `onPong` 配置：

```typescript
Tkwf.configure("default", {
  endpoint: "/graphql",
  onPong: { intervalMinutes: 5, handler: (status) => {
    // 每 5 分钟 ping 一次（仅用户活跃时）
    if (!status.isAuthenticated) {
      // 会话已过期，跳转登录
    }
  }},
});
```

### 请求/响应拦截器

在 `Tkwf.configure()` 中配置：

```typescript
Tkwf.configure("default", {
  endpoint: "/graphql",
  onRequest: (req) => {
    console.log(`→ ${req.type} ${req.field}`);
  },
  onResponse: (res, req) => {
    console.log(`← ${req.field} (${res.durationMs}ms)`);
  },
});
```

### 事件监听（V1.0.8）

服务端可在 RPC 响应侧信道携带领域事件（GraphQL `extensions.tkwf.events` / REST `X-TKWF-Events` 响应头）。客户端通过 `onEvent` 注册 Handler，每次响应自动解包派发——**不破坏业务返回值，事件走独立侧信道**：

```typescript
const host = DomainHostClient.init("my-app", {
  endpoint: "/graphql",
});

// 注册事件 Handler（事件名匹配 RpcEventData.name）
host.onEvent("OrderCreated", (event) => {
  console.log(`订单已创建：${JSON.stringify(event.data)}`);
});

// 终端或批量管理（高级用法）
const bus = host.getEventBus();
bus.on("OrderShipped", (event) => { /* ... */ });
bus.off("OrderShipped", handler);   // 显式注销
bus.clear();                        // 清空所有 Handler
```

事件载荷结构：

```typescript
interface RpcEventData {
  name: string;           // 事件名（如 "OrderCreated"）
  type: string;           // 完整类型名（如 "TKW.MyProject.Events.OrderCreatedEvent"）
  data: unknown;          // 事件字段（JSON 化）
  triggeredBy?: string;   // 触发者（可选）
  timestamp: string;      // ISO 时间戳
  correlationId?: string; // 关联 ID（可选）
}
```

**特性**：
- 优先级：用户 `onResponse` interceptor 先于事件派发触发
- 容错：单条事件解析失败自动跳过（不丢整个侧信道）；事件 Handler 抛错不外泄
- 无事件响应时 `res.events === undefined`，现有行为完全不变
- `dispose()` 后事件不再派发（Handler 已清空）

### 资源释放

```typescript
// React 中
useEffect(() => {
  return () => Tkwf.reset(); // 或直接不处理（建议在应用卸载时处理）
}, []);
```

### REST 文件上传

RestTransport 独占的文件上传能力（GraphQLTransport 不支持）：

```typescript
import { RestTransport } from "@tkwf/tsclient";

const transport = new RestTransport({
  url: "http://localhost:5000",
  pathPrefix: "/api",
});

// 直接上传文件
const result = await transport.uploadFile<{ url: string }>(
  "merchant/upload",   // URL 路径：POST /api/merchant/upload
  fileBlob,            // File 或 Blob
  "file",              // FormData 字段名（默认 "file"）
  { category: "avatar" }, // 额外 FormData 字段
  sessionKey,          // 会话 Key
);

// 或通过 DomainHostClient 获取 transport 实例
// 注意：uploadFile 需要直接操作 transport 对象，不经过 Use() 调用
```

> `uploadFile()` 走独立的 `multipart/form-data` POST 路径，不经过 `executeHttp()` 通用流程，因此不会触发重试逻辑。

---

## 设计方案

### 架构分层

```
┌──────────────────────────────────────────────────┐
│                  DomainHostClient                  │  ← 顶层工厂（入口）
│   init() → GetGuest() / GetUser() / dispose()     │
└──────────────────────┬───────────────────────────┘
                       │
┌──────────────────────▼───────────────────────────┐
│                  DomainClientUser                  │  ← 用户会话管理
│   loginAs() / loginBySms() / loginByContext()     │
│   Use() / query() / mutate() / ping()             │
└──────────────────────┬───────────────────────────┘
                       │
┌──────────────────────▼───────────────────────────┐
│                    ServiceProxy                    │  ← 动态代理
│   createUse()                                     │
│   方法名 → query/mutation 自动映射                  │
│   （operationKinds 权威判定，V1.0.11）             │
└──────────────────────┬───────────────────────────┘
                       │
┌──────────────────────▼───────────────────────────┐
│               Transport 接口层                      │  ← 多协议抽象
│   execute<T>(operation)                           │
└──────────┬──────────────────────┬────────────────┘
           │                      │
┌──────────▼──────────┐  ┌───────▼─────────────────┐
│   GraphQLTransport   │  │      RestTransport        │
│  GraphQL 文档构建    │  │  GET ↔ query / POST ↔    │
│  + HTTP 请求         │  │  mutation + 文件上传      │
└──────────┬──────────┘  └───────┬─────────────────┘
           │                      │
           └──────────┬──────────┘
                      │
┌─────────────────────▼────────────────────────────┐
│                BaseHttpTransport                   │  ← 通用 HTTP 生命周期
│  onRequest → signHandler → fetch + retry →       │
│  onResponse                                      │
└──────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────┐
│               DomainClientError                    │  ← 类型化错误码体系
│  NETWORK_ERROR / AUTH_EXPIRED / FORBIDDEN / ...   │
└──────────────────────────────────────────────────┘
```

### 传输协议抽象

核心设计思想：**Transport 接口** 定义了统一的 `execute()` 契约，上层（ServiceProxy、DomainClientUser）无需感知底层传输协议。

```typescript
interface Transport {
  execute<T>(operation: {
    field: string;          // 操作名称（GraphQL field 或 REST URL 路径段）
    type: "query" | "mutation";
    variables?: Record<string, unknown>;
    variableTypes?: Record<string, string>;  // GraphQL 变量类型声明（V4.9.26，复杂 DTO 入参必须）
    sessionKey?: string;
    bearerToken?: string;
    signal?: AbortSignal;
    selection?: string;     // GraphQL 子字段选择（仅 GraphQLTransport 使用）
    timeoutMs?: number;     // v4.10.173: 有限正数（ms），覆盖整个逻辑调用
    tenantId?: number | string | null;  // v4.10.173: 调用级三态覆盖
    idempotencyKey?: string;            // v4.10.173: mutation 重试资格（不注入 wire）
  }): Promise<T>;
  executeRawGraphQL<T>(
    query: string,
    sessionKey?: string,
    bearerToken?: string,   // v4.10.173 破坏性：原位置 signal 删除
    options?: TkwfCallOptions,
  ): Promise<T>;
}
```

`DomainHostClient.init()` 通过 `transportType: "graphql" | "rest"` 选择实现，应用层代码无需改动。

### BaseHttpTransport — 通用 HTTP 生命周期

`BaseHttpTransport` 是抽象基类，封装了所有 HTTP 传输共享的生命周期：

1. **`onRequest` 拦截器** — 请求前回调，可修改上下文
2. **`signHandler`** — 请求签名，注入自定义 header
3. **`fetch + 指数退避重试`** — 支持可配置的重试策略 + jitter
4. **`onResponse` 拦截器** — 响应后回调，记录耗时

子类只需实现两个抽象方法：
- `execute()` — 构建协议特定的请求体（GraphQL 文档 或 REST URL+JSON）
- `parseResponse()` — 从 HTTP 响应 JSON 中提取结果

### GraphQLTransport

- 自动构建 GraphQL 文档（变量声明、传入、字段选择）
- 自动推断变量 GraphQL 类型（`String!`, `Int!`, `Float!`, `Boolean!`, `[Type]`, `JSON`）
- `variableTypes` 覆盖 — 显式声明复杂 DTO/列表入参的 GraphQL 类型（`inferGraphQLType` 对 object 只能推断 `JSON`，需 codegen 生成并经 Use() 的 `variableTypesMap` 透传，见上）
- 支持 `selection` 子字段选择（HotChocolate 必须）
- 始终使用 `POST` 方法

### RestTransport

- 权威驱动：`restOperations`（契约 IR `operations[].rest` 生成常量）——方法/路由占位符/模块前缀/Route·Query·Body 绑定/失败语义见上文「REST 路由规则（v4.10.174 / ADR159）」
- `restModulePrefixes` 运行期覆盖模块前缀；`restUrlMap`/`urlMap` 显式路径覆盖；无元数据且非显式逃逸/内置端点 → `INVALID_ARGUMENT`
- 不做 REST 字段投影（`selection` 忽略；`?fields` 仅 legacy urlMap 逃逸边界保留）
- 额外提供 `uploadFile()` 文件上传方法（独占，GraphQL 不支持；不经 rest meta 解析）

### 动态代理（ServiceProxy）

- `Use()` — thenable Proxy，支持 `await` / `.onSuccess()` / `.onError()`
- `operationKinds` — **V1.0.11（G16 根治）**：操作→类型权威映射（codegen 产物，schema 根类型权威判定），判定优先级最高——命中即直接决定 query/mutation，不再走前缀启发式（根治 HTTP 400）
- 方法名前缀启发式判断 query/mutation（**V1.0.11 起废弃**，仅未接线 operationKinds 的向后兼容兜底；命中触发单次告警）
- `selectionMap` — 自动附加子字段选择（GraphQL 模式）
- `variableTypesMap` — 自动透传变量 GraphQL 类型声明（V1.0.10，codegen 同源生成；复杂 DTO 入参必需，见上）
- `explicitMutations` — 覆盖前缀启发式判断（V1.0.11 起为 operationKinds 之后的兜底）
- `suppressHeuristicWarning` — V1.0.11：关闭废弃前缀启发式单次告警（生产环境可静默）

### 类型化错误码

| 错误码 | HTTP 状态码 | GraphQL 扩展码 | 说明 |
|--------|-------------|----------------|------|
| `NETWORK_ERROR` | — | — | 网络故障（仅 query 默认可重试；clientOnly 不参与服务端码映射） |
| `AUTH_EXPIRED` | 401 | — | 401 兜底：响应体无可用 `errorCode` 时为会话失效（不再由 AUTH_FAILED 覆写产生） |
| `AUTH_REQUIRED` | 401 | `AUTH_REQUIRED` | 未登录/会话过期（sessionKey 会话自动清会话+storage 并通知 onAuthRequired） |
| `AUTH_FAILED` | 401 | `AUTH_FAILED` | 登录失败（onAuthFailed；不清已有会话） |
| `INVALID_CREDENTIALS` | 401 | `INVALID_CREDENTIALS` | 凭据无效（归 onAuthFailed，不当作会话过期） |
| `FORBIDDEN` | 403 | `FORBIDDEN` | 权限不足 |
| `NOT_FOUND` | 404 | `NOT_FOUND` | 资源不存在 |
| `CONFLICT` | 409 | `CONFLICT` | 数据冲突 |
| `RATE_LIMITED` | 429 | — | 被限流 |
| `TIMEOUT` | 408/504 | `TIMEOUT` | 超时 |
| `VALIDATION_ERROR` | — | `VALIDATION_ERROR` | 参数校验失败 |
| `SERVER_ERROR` | 500+ | — | 服务端错误（可重试） |
| `CANCELLED` | — | — | 请求被取消 |
| `UNKNOWN` | — | — | 未分类错误 |
| `INVALID_ARGUMENT`（V1.0.12） | 400 | — | 外部 IdP 登录参数校验失败（channelType 空/缺 code，前置守卫或服务端透传） |
| `EXTERNAL_LOGIN_FAILED`（V1.0.12） | — | — | 外部 IdP 登录传输失败（无 REST 通道/网络失败） |
| `JWT_SESSION_INVALID`（V1.0.12） | 400 | — | JWT 会话无效（响应缺 wire `access_token`（归一后缺 `accessToken`）/ refresh 失效需重登） |

---

## 核心模块

### ChainablePromise

**ChainablePromise**（Use）：
- `then` / `catch` 可用（thenable）
- `await` 可用
- `.onSuccess(fn)` — 成功回调
- `.onError(fn)` — 错误回调（错误继续传播）
- 支持全局错误处理器

### Pager — 分页 URL 构建器

```typescript
const pager = new Pager({
  page: 2,
  pageSize: 20,
  total: 95,
  baseUrl: "/products",
  extraParams: { status: "active" },
});

pager.isFirst    // false
pager.isLast     // false
pager.prevPage   // "/products?page=1&pageSize=20&status=active"
pager.nextPage   // "/products?page=3&pageSize=20&status=active"
pager.lastPage   // "/products?page=5&pageSize=20&status=active"
pager.pages      // [1, 2, 3, 4, 5]
pager.withPageSize(50) // "/products?page=1&pageSize=50&status=active"
```

### QueryString — URL 查询参数字符串工具

```typescript
// 类型化解析
const filters = QueryString.parse({
  page:   { type: Number, default: 1 },
  status: { type: String, default: "active" },
  tags:   { transform: (raw) => raw.split(",") },
}, "?page=2&status=inactive&tags=a,b,c");
// → { page: 2, status: "inactive", tags: ["a", "b", "c"] }

// 构建查询字符串
QueryString.composite({ page: 1, status: "active" });
// → "?page=1&status=active"

// 推送到 URL（不刷新页面）
QueryString.push({ page: 3, status: "active" });
```

## 重试策略

默认对 `NETWORK_ERROR` 和 `SERVER_ERROR` 进行最多 3 次重试（**仅 query 默认重试**）：

```typescript
const host = DomainHostClient.init("my-app", {
  endpoint: "/graphql",
  retry: {
    maxAttempts: 5,          // 最多重试次数
    baseDelaySeconds: 2,     // 初始延迟（指数增长）
    maxDelaySeconds: 30,     // 最大延迟
    jitter: true,            // 随机抖动防雪崩
    retryOn: ["NETWORK_ERROR", "SERVER_ERROR"],
    retryMutations: false,   // mutation 默认不重试；true 且变量带 idempotencyKey/idempotency_key 才重试
  },
});
```

- 429（`RATE_LIMITED`）**永不自动重试**（即使加入 `retryOn` 也不会重试）。v4.10.172 起统一排除集为 `RATE_LIMITED` / `INVALID_ARGUMENT` / `CANCELLED` / `TIMEOUT`，该判定**优先于显式 `retryOn`**。
- 退避等待可被 `AbortSignal` 取消。
- `DomainClientError` 新增 `translationKey`/`messageArgs`/`traceId`/`httpStatus`/`details`；`TkwfConfig` 支持 `storageKey`（与场景名解耦）、`onAuthRequired`/`onAuthFailed`/`onServiceError`、`tenantId`/`tenantIdProvider`。
- `randomCodeVerifier()` 采用拒绝采样（`unbiasedLimit = 198`，v4.10.172），消除模偏差且保持 43 位 RFC 7636 unreserved 字符集；空事件名 `emit` 为 no-op（与 Dart/ArkTS 一致）。

## RPC 缓存（V1.0.9，可选）

`@tkwf/tsclient` 核心保持零运行时依赖；缓存能力借鉴 [TanStack Query](https://tanstack.com/query) 的框架无关核心 `@tanstack/query-core`（缓存/去重/SWR/失效），以 **optional peerDependency + 懒加载** 形态接入：不安装 query-core 时行为与之前完全一致，安装后通过 `@tkwf/tsclient/cache` 子路径获得缓存 API。

### 安装

```bash
# React 消费端（若已用 @tanstack/react-query，query-core 已在 node_modules，无需安装）
npm install @tanstack/query-core
```

SDK 的 `@tanstack/query-core` 为 **optional peerDependency**——npm 不会自动安装，仅在使用缓存功能时需要。

### 使用

```tsx
// React 示例（Vue 消费端用 @tanstack/vue-query，接入方式相同）
import { useQuery } from "@tanstack/react-query";
import { Tkwf } from "@tkwf/tsclient";
import { createRpcQueryKey, createRpcQueryFn, enableRpcCache } from "@tkwf/tsclient/cache";
import type { QueryClient } from "@tanstack/query-core";

// 应用入口调用一次（每次调用创建独立 QueryClient，勿在组件内调用）
const cache = await enableRpcCache<QueryClient>();
const client = cache.getQueryClient();

// 共享同一组 variables，防止 key/fn 分叉导致缓存 miss
const variables = { page: 1 };
const queryFn = createRpcQueryFn({
  scenario: "default", field: "getOrders", type: "query",
  variables, selection: "id,name",
  transport: Tkwf.User.getTransport(),
  getSessionKey: () => Tkwf.User.sessionKey,
});
const keyOptions = { timeoutMs: 5000, tenantId: "42" }; // callOptions 逻辑四字段（selection/variableTypes 保持顶层）
const queryFn = createRpcQueryFn({
  scenario: "default", field: "getOrders", type: "query",
  variables, selection: "id,name",
  transport: Tkwf.User.getTransport(),
  getSessionKey: () => Tkwf.User.sessionKey,
  callOptions: keyOptions,
});
const queryKey = createRpcQueryKey(
  "default", Tkwf.User.sessionKey, "getOrders", variables, "id,name", keyOptions,
);

const { data, isPending } = useQuery({ queryKey, queryFn, queryClient: client });
```

### 会话清理

缓存 key 采用**会话分桶** `[scenario, sessionKey, field, variables, selection]`——不同登录会话数据天然隔离。v4.10.173 起若调用级 `RpcCallOptions.tenantId` 指定（`null`/空白为 `suppress` 标记），追加可选第 6 段租户键并保持旧 5 元组不变；`ctx.signal` 与 `callOptions.signal` 任一取消都会中止（finally 清理监听）。环境级租户（host/provider）不入键：host 租户应按会话固定，运行期修改 host 租户须手动 `clearSession`。

> ⚠️ **`logout()` 不会自动清缓存** —— 必须在登出流程中显式调用 `clearSession`，否则旧会话缓存残留：

```typescript
// 登出流程
await Tkwf.User.logout();
cache.clearSession("default", oldSessionKey);  // 先 cancel 再 remove，防 in-flight 竞态
```

### Vite 配置

Vite dev 模式对可选依赖的动态 import 可能报 `Failed to resolve import`，需在 `vite.config.ts` 排除预构建：

```typescript
export default defineConfig({
  optimizeDeps: { exclude: ["@tanstack/query-core"] },
});
```

### 重试协调

SDK 的 transport 层已有重试（见上节），缓存层默认 `retry: false`（**单一重试归属**）——transport 重试失败后，TanStack 不再二次重试。如消费端需由 TanStack 接管重试，请将 transport 配置为不重试（`retryOn: []` 或 `maxAttempts: 1`），并在 query 配置中显式设置 `retry`。

### 事件语义

v1.0.8 的 RPC 事件（GraphQL `extensions.tkwf.events` / REST `X-TKWF-Events`）在**真实请求后**由 transport 派发；缓存命中不产生真实请求，因此**不重放事件**——符合"事件是已发生的一次性领域信号"语义。带事件的响应 data 会被正常缓存；如需对带事件响应禁用缓存，在 TanStack 侧配置 `gcTime: 0` / `staleTime: Infinity` + 手动 `invalidateQueries`。

### 依赖缺失

未安装 `@tanstack/query-core` 时调用 `enableRpcCache()` 会抛引导错误：

```
The "@tanstack/query-core" package is required for the RPC cache. Install it: npm install @tanstack/query-core
```

## SSR 支持

- `DomainClientUser` 自动检测 `sessionStorage` 可用性，不可用时使用内存存储
- `DomainHostClient` 的心跳监测在 SSR 环境自动跳过
- `QueryString.parse` 在无 `window` 环境可传入 `searchString` 参数

## 开发

```bash
npm run build  # 编译 dist/（含 tkwf-contract CLI）
npm test       # 运行测试（23 test files / 571 tests）
npm run test   # vitest
```

## 参考

### 完整示例

DMP-Lite.AdminWeb 项目包含一份覆盖 SDK 所有场景的模板文件：

```
DMP-Lite.Merchant.AdminWeb/src/templates/ts-domain-client-examples.ts
```

涵盖以下场景（每个场景标注测试状态）：

| 部分 | 场景 | 状态 |
|------|------|------|
| 初始化 | GraphQL / REST / 自定义重试 | ✅ 测试通过 |
| 认证 | 密码登录 / 短信登录 / Context 登录 / 安全登录 / 安全注册 / 登出 | ✅/⏳/❌ |
| 会话 | 恢复会话 / 心跳 / 手动 Ping | ✅ |
| 业务 API | Use<T>() / 通用 query/mutate | ✅ |
| 错误处理 | 按错误码分发 / 全局处理器 | ✅ |
| 拦截器 | 请求/响应日志 / 请求签名 | ✅ |
| Crypto | PBKDF2 / HMAC / 编码转换 | ✅ |
| 工具类 | Pager / QueryString | ✅ |
| React 集成 | 资源释放 / RpcCache（`@tkwf/tsclient/cache` + TanStack） | ✅ |

## 许可

MIT
