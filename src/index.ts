export { DomainClientError, toErrorCode } from "./domain-client-error";
export type { ErrorCode } from "./domain-client-error";

export { GraphQLTransport } from "./transport";
export { RestTransport, diffRestRouting } from "./rest-transport";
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
} from "./rest-transport";
export { isRawResultTransport } from "./transport";
export type { TkwfRawResultTransport } from "./transport";
export type {
  Transport,
  TransportOptions,
  SignHandler,
  RequestContext,
  ResponseContext,
  TkwfCallOptions,
  ExternalLoginResult,  // V1.0.12
} from "./transport";

export { ChainablePromise } from "./chainable";
export type { CallbackOptions } from "./chainable";

export { QueryString } from "./query-string";
export {
  OAUTH_CALLBACK_FIELDS,           // V1.0.12
  resolveOAuthCallback,            // V1.0.12
} from "./query-string";
export type {
  QueryStringFieldOptions, QueryStringSchema, ParsedResult,
  OAuthCallbackResult,             // V1.0.12
} from "./query-string";

export { Pager } from "./pager";
export type { PagerOptions } from "./pager";

export { ServiceProxy } from "./service-proxy";
export type { ServiceProxyOptions, GlobalErrorHandler } from "./service-proxy";

export { DomainClientUser } from "./domain-client-user";
export type {
  DomainClientUserOptions, LoginPayload, PingResult, ChallengeResponse, RegisterResult,
  ExternalSession,  // V1.0.12
  ChaptchaChallenge, SmsCodeSendResult,  // V1.1.0
} from "./domain-client-user";
export type {
  RedeemedTicketPayload,  // V1.1.0（wire 契约类型位于 transport 契约层）
} from "./transport";

export { DomainHostClient } from "./domain-host-client";
export type { DomainHostClientOptions, PongHandler } from "./domain-host-client";

// V1.0.8 — RPC 响应携带事件（ADR33 侧信道）
export { TkwfEventBus, parseRpcEventEnvelope, base64UrlDecode } from "./event";
export type { RpcEventData, RpcEventEnvelope, EventHandler } from "./event";

// V1.0.4 — Tkwf 门面工厂
export { Tkwf } from "./tkwf";
export type { TkwfConfig } from "./tkwf";

// V1.0.6 — GraphQL_Api.md 文档生成器
export * from "./codegen";

// V4.5
export { AuthCrypto, pbkdf2, hmac, randomSalt, randomCodeVerifier, bytesToHex, hexToBytes, base64ToBytes } from "./crypto";  // randomCodeVerifier: V1.1.0
export type { AuthCryptoApi } from "./crypto";

// V4.9.20 — QueryBuilder 链式查询
export { QueryBuilderBase, registerQueryBuilder, createQueryBuilder, resetQueryBuilderRegistry, getQueryBuilderFactory, LeafNode, CompoundNode, createOperators, createStringOps, createEnumOps, createNumberOps, createDecimalOps, createDateOps, createBooleanOps, dummyAsc, dummyDesc, ENUM_META_TYPE, GRAPHQL_DECIMAL_LITERAL_PATTERN } from "./query-builder";
export type { QueryBuilderFactory } from "./query-builder";
export { PagedResponse, PageInfoData, AggregateResponse, AggregateFieldsBuilder, GroupBuilder, GraphQLRawLiteral } from "./query-builder-types";
export type {
  PredicateNode, StringFieldOperators, EnumFieldOperators, NumberFieldOperators, DecimalFieldOperators,
  DateFieldOperators, BooleanFieldOperators, SortNode,
  GraphQLRawLiteralKind,
  OperationFilterInput, StringOperationFilterInput, BooleanOperationFilterInput,
  EnumOperationFilterInput, Connection, Edge, PageInfo,
  SelectFieldsOf, OrderByFieldsOf,
} from "./query-builder-types";
