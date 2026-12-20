// V1.0.6: codegen 模块入口

export { parseGraphQLSchema, buildVariableTypesMap, buildOperationKinds } from "./schema-parser.js";
export type {
  ParsedSchema, ParsedOperation, ParsedArg,
  ParsedType, ParsedField, GraphQLScalar,
} from "./schema-parser.js";

export { generateGraphQLApiDoc, DEFAULT_SCALAR_TS_MAP } from "./graphql-api-doc.js";
export type {
  GenerateGraphQLApiDocOptions, ExposureStatus,
} from "./graphql-api-doc.js";

// v4.10.169 (ADR150 / S1): 共享契约抽取器（schema + api-contract + error-codes + config → contract.ir.json）
export { extractContractIR, renderTsErrorCodes, canonicalJson } from "./extract.js";
export type {
  ContractIR, IrOperation, IrArg, IrRest, IrType, IrField, IrEnum,
  IrQueryableEntity, IrQueryableEntityField, IrErrorCode,
  ApiContractLike, ErrorCodesLike, CodegenConfigLike, CodegenDocConfig,
  IrExposureStatus, ExtractContractOptions,
} from "./extract.js";

// v4.10.169 (ADR150 / S1.3): IR → 客户端产物 emitter（TS + 契约文档；只消费 IR）
export { renderTsClient } from "./emit-ts.js";
export { renderGraphQLApiDoc } from "./emit-doc.js";