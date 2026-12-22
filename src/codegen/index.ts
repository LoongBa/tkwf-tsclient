// v4.10.169 (ADR150 / S1 审核 MAJOR-4): codegen 模块入口——仅新契约单源 API（旧 parseGraphQLSchema/
// buildVariableTypesMap/buildOperationKinds/generateGraphQLApiDoc 双链导出已移除，schema 解析为抽取器内部实现）。

export { extractContractIR, renderTsErrorCodes, canonicalJson, DEFAULT_SCALAR_WIRES } from "./extract.js";
export type {
  ContractIR, IrOperation, IrArg, IrRest, IrType, IrField, IrEnum,
  IrQueryableEntity, IrQueryableEntityField, IrErrorCode, IrScalarWire,
  ApiContractLike, ApiControllerLike, ErrorCodesLike, CodegenConfigLike, CodegenDocConfig,
  IrExposureStatus, ExtractContractOptions,
} from "./extract.js";

// v4.10.169 (ADR150 / S1.3): IR → 客户端产物 emitter（TS + 契约文档；只消费 IR）
export { renderTsClient } from "./emit-ts.js";
export { renderGraphQLApiDoc } from "./emit-doc.js";
export {
  ARKTS_CODEGEN_GENERATOR,
  ARKTS_CODEGEN_VERSION,
  ARKTS_CONTRACT_FILES,
  ArktsEmitError,
  TKWFSDK_EXPORTED_NAMES,
  renderArktsContract,
  renderArktsServerErrorCodes,
} from "./emit-arkts.js";