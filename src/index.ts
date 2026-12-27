export { DomainClientError, toErrorCode } from "./domain-client-error.js";
export type { ErrorCode } from "./domain-client-error.js";

export { GraphQLTransport } from "./transport.js";
export { RestTransport, diffRestRouting } from "./rest-transport.js";
export type {
  RestTransportOptions,
  TkwfRestMethod,
  TkwfRestBindingSource,
  TkwfRestBinding,
  TkwfRestOperationMeta,
  TkwfRestPrefixDiagnosticsMode,
  TkwfRestPrefixDrift,
  TkwfRestRoutingManifest,
  TkwfUploadOptions,
} from "./rest-transport.js";
export { isRawResultTransport } from "./transport.js";
export type { TkwfRawResultTransport } from "./transport.js";
export type {
  Transport,
  TransportOptions,
  SignHandler,
  RequestContext,
  ResponseContext,
  TkwfCallOptions,
  ExternalLoginResult,  // V1.0.12
} from "./transport.js";

export { ChainablePromise } from "./chainable.js";
export type { CallbackOptions } from "./chainable.js";

export { QueryString } from "./query-string.js";
export {
  OAUTH_CALLBACK_FIELDS,           // V1.0.12
  resolveOAuthCallback,            // V1.0.12
} from "./query-string.js";
export type {
  QueryStringFieldOptions, QueryStringSchema, ParsedResult,
  OAuthCallbackResult,             // V1.0.12
} from "./query-string.js";

export { Pager } from "./pager.js";
export type { PagerOptions } from "./pager.js";

export { ServiceProxy } from "./service-proxy.js";
export type { ServiceProxyOptions, GlobalErrorHandler } from "./service-proxy.js";

export { DomainClientUser } from "./domain-client-user.js";
export type {
  DomainClientUserOptions, LoginPayload, PingResult, ChallengeResponse, RegisterResult,
  ExternalSession,  // V1.0.12
  ChaptchaChallenge, SmsCodeSendResult,  // V1.1.0
} from "./domain-client-user.js";
export type {
  RedeemedTicketPayload,  // V1.1.0（wire 契约类型位于 transport 契约层）
} from "./transport.js";

export { DomainHostClient } from "./domain-host-client.js";
export type { DomainHostClientOptions, PongHandler } from "./domain-host-client.js";

// V1.0.8 — RPC 响应携带事件（ADR33 侧信道）
export { TkwfEventBus, parseRpcEventEnvelope, base64UrlDecode } from "./event.js";
export type { RpcEventData, RpcEventEnvelope, EventHandler } from "./event.js";

// V1.0.4 — Tkwf 门面工厂
export { Tkwf } from "./tkwf.js";
export type { TkwfConfig } from "./tkwf.js";

// V1.0.6 — GraphQL_Api.md 文档生成器
export * from "./codegen/index.js";

// V4.5
export { AuthCrypto, pbkdf2, hmac, randomSalt, randomCodeVerifier, bytesToHex, hexToBytes, base64ToBytes } from "./crypto.js";  // randomCodeVerifier: V1.1.0
export type { AuthCryptoApi } from "./crypto.js";

// V4.9.20 — QueryBuilder 链式查询
export { QueryBuilderBase, registerQueryBuilder, createQueryBuilder, resetQueryBuilderRegistry, getQueryBuilderFactory, LeafNode, CompoundNode, createOperators, createStringOps, createEnumOps, createNumberOps, createDecimalOps, createDateOps, createBooleanOps, dummyAsc, dummyDesc, ENUM_META_TYPE, GRAPHQL_DECIMAL_LITERAL_PATTERN } from "./query-builder.js";
export type { QueryBuilderFactory } from "./query-builder.js";
export { PagedResponse, PageInfoData, AggregateResponse, AggregateFieldsBuilder, GroupBuilder, GraphQLRawLiteral } from "./query-builder-types.js";
export type {
  PredicateNode, StringFieldOperators, EnumFieldOperators, NumberFieldOperators, DecimalFieldOperators,
  DateFieldOperators, BooleanFieldOperators, SortNode,
  GraphQLRawLiteralKind,
  OperationFilterInput, StringOperationFilterInput, BooleanOperationFilterInput,
  EnumOperationFilterInput, Connection, Edge, PageInfo,
  SelectFieldsOf, OrderByFieldsOf,
} from "./query-builder-types.js";
