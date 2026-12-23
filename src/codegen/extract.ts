// v4.10.169 (ADR150 / S1): 共享契约抽取器——schema + api-contract + error-codes + config → contract.ir.json
// 唯一允许解析 schema / 推导分组、selection、variableTypes、queryableEntities 的位置（P2）。
import {
  CLIENT_ONLY_ERROR_CODES,
} from "../domain-client-error.js";
import {
  parseGraphQLSchema,
  type ParsedSchema,
  type ParsedType,
  type ParsedField,
  type ParsedArg,
} from "./schema-parser.js";
import {
  DEFAULT_SCALAR_WIRES,
  KNOWN_SCALAR_NAMES,
  type IrScalarWire,
} from "./scalar-registry.js";

export { DEFAULT_SCALAR_WIRES, KNOWN_SCALAR_NAMES } from "./scalar-registry.js";
export type { IrScalarWire } from "./scalar-registry.js";

export interface IrArg {
  name: string;
  gqlType: string;
  isNonNull: boolean;
  isList: boolean;
  listElemNonNull?: boolean;
  /** 嵌套列表（additive，缺省省略；ArkTS emitter fatal 证据） */
  nestedList?: true;
  defaultValue?: string;
  variableType: string;
}

export interface IrOperation {
  field: string;
  kind: "query" | "mutation";
  service: string;
  controller?: string;
  args: IrArg[];
  returnType: string;
  returnIsList: boolean;
  returnIsNonNull: boolean;
  /** 返回列表元素是否非空（`[T!]` 的 `!`），仅 returnIsList=true 且非空时写入（S3 审核 M-2） */
  returnListElemNonNull?: boolean;
  /** 返回类型为嵌套列表（additive，缺省省略） */
  nestedList?: true;
  selection?: string;
  variableTypes: Record<string, string>;
  rest?: IrRest;
  description?: string;
}

export type IrRestMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export type IrRestBindingSource = "Route" | "Query" | "Body" | "None";

export interface IrRestBinding {
  name: string;
  source: IrRestBindingSource;
  wireName: string;
  isBodyWrapper: boolean;
}

export interface IrRest {
  method: IrRestMethod;
  route: string;
  moduleKey: string;
  moduleDefaultPrefix: string;
  subDomain?: string;
  subDomainRoutePrefix?: string;
  exposed: boolean;
  bindings: Array<IrRestBinding>;
}

const IR_REST_METHODS: ReadonlySet<string> = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);

/** 绑定 source 封闭集归一（大小写不敏感；`switch` 无原型链键查找面）。 */
function normalizeIrRestBindingSource(
  rawSource: string,
  operationField: string,
  bindingName: string,
): IrRestBindingSource {
  switch (rawSource.trim().toLowerCase()) {
    case "route":
      return "Route";
    case "query":
      return "Query";
    case "body":
      return "Body";
    case "none":
      return "None";
    default:
      throw new Error(
        `[tkwf-contract] 操作 '${operationField}' 参数绑定 '${bindingName}' source '${rawSource}' 非法（仅支持 Route/Query/Body/None）→ fail-loud。`,
      );
  }
}

export interface IrField {
  name: string;
  gqlType: string;
  isNonNull: boolean;
  isList: boolean;
  /** 列表元素是否非空（`[T!]` 的 `!`），仅 isList=true 时有效（S1 审核 MAJOR-2） */
  listElemNonNull?: boolean;
  /** 嵌套列表（additive，缺省省略） */
  nestedList?: true;
  isScalar: boolean;
  description?: string;
}

export interface IrType {
  name: string;
  kind: "object" | "interface" | "input";
  fields: IrField[];
  /** 输入类型带 `@oneOf`（additive，缺省省略） */
  oneOf?: true;
  /** SDL `implements`（additive，缺省省略） */
  implements?: string[];
  description?: string;
}

export interface IrEnum {
  name: string;
  values: string[];
}

export interface IrQueryableEntityField {
  name: string;
  gqlType: string;
  operatorFamily: "string" | "number" | "decimal" | "date" | "boolean" | "enum";
}

export interface IrQueryableEntity {
  name: string;
  resolverField: string;
  defaultFields: string[];
  fields: IrQueryableEntityField[];
}

export interface IrErrorCode {
  name: string;
  code: string;
  category: string;
  description: string;
  defaultHandling: string;
  /** 仅客户端使用（如 NETWORK_ERROR）——不得进入服务端错误码映射表（S1 审核 MINOR-1） */
  clientOnly?: boolean;
}

export interface CodegenDocConfig {
  /** 文档标题中的业务域名称（默认取 IR domain 或 "GraphQL"） */
  domainName?: string;
  /** DTO 展开与速查表忽略的字段名（默认 ["isFromPersistentSource", "toDto"]） */
  ignoredFields?: string[];
  /** 页面路由 → 使用操作（文档第五章） */
  pageMapping?: Record<string, string[]>;
  /** 缺口表阻塞页面：操作名 → 路由 */
  blockingPages?: Record<string, string>;
  /** 操作说明覆盖：操作名 → 说明文字 */
  descriptions?: Record<string, string>;
}

export type IrExposureStatus = "exposed" | "unexposed" | "missing" | "partial";

export interface ContractIR {
  irSchemaVersion: 1;
  schemaVersion: number;
  contractHash: string;
  schemaHash: string;
  /** 业务域（必填非空；与 Dart IR 解析器一致） */
  domain: string;
  /** 标量 → TS 类型覆盖（消费方 config.scalars；emitter 在默认映射之上合并） */
  scalars?: Record<string, string>;
  /** v4.10.180 (ADR162): 已知标量线形态（固定全量映射；四端 emitter 消费做一致性校验） */
  scalarWires?: Record<string, IrScalarWire>;
  /** 文档渲染配置（消费方 config.doc；进入 IR 以保持 emitter 只读 IR） */
  doc?: CodegenDocConfig;
  /** 暴露状态清单（消费方 config.exposureStatus；供文档缺口表使用） */
  exposureStatus?: Record<string, IrExposureStatus>;
  /** SDL union 类型名（additive，无 union 时省略；ArkTS emitter fatal 证据） */
  unions?: string[];
  operations: IrOperation[];
  types: IrType[];
  enums: IrEnum[];
  queryableEntities: IrQueryableEntity[];
  errorCodes: IrErrorCode[];
  manifest: {
    schemaVersion: number;
    sourceHashes: { schema: string; apiContract: string; errorCodes: string; config: string };
    operationCount: number;
    typeCount: number;
    enumCount: number;
    queryableEntityCount: number;
    errorCodeCount: number;
    operationNames: string[];
  };
}

export interface ApiControllerLike {
  name: string;
  moduleKey?: string;
  moduleDefaultPrefix?: string;
  subDomain?: string;
  subDomainRoutePrefix?: string;
  methods: Array<{
    name: string;
    graphqlField: string;
    isExposed: boolean;
    /** v4.10.169 S1 审核 BLOCKER-1: GraphQL 暴露判据（与 isExposed=GraphQL||REST 严格区分）；缺失 → fail-loud */
    exposeGraphQL?: boolean;
    apiType?: string;
    restMethod?: string;
    restRoute?: string;
    parameterBindings?: Array<{ name: string; source: string; wireName: string; isBodyWrapper?: boolean }>;
  }>;
}

export interface ApiContractLike {
  schemaVersion?: number;
  sourceHash?: string;
  domain?: string;
  controllers: ApiControllerLike[];
}

export interface ErrorCodesLike {
  schemaVersion?: number;
  sourceHash?: string;
  codes: Array<{ name: string; code: string; category?: string; description?: string; defaultHandling?: string; clientOnly?: boolean }>;
}

export interface CodegenConfigLike {
  schemaVersion?: number;
  exposureStatus?: Record<string, IrExposureStatus>;
  /** 服务分组显式覆盖（operation field → 服务基名，如 "Auth" / "PaymentLog"） */
  groupOverrides?: Record<string, string>;
  scalars?: Record<string, string>;
  /** 消费方开放业务码显式清单（P5/M5；不自动扫描服务端） */
  errorCodes?: string[];
  /** GraphQL_Api.md 文档渲染配置（随 IR 持久化，发射器只读 IR） */
  doc?: CodegenDocConfig;
}

export interface ExtractContractOptions {
  schemaText: string;
  apiContract: ApiContractLike;
  errorCodes: ErrorCodesLike;
  config?: CodegenConfigLike;
  domain?: string;
}

const SKIP_METHODS = new Set(["toDto", "toEntity", "applyToEntity"]);
const MAX_SELECTION_DEPTH = 3;

function normalizeControllerName(name: string): string {
  if (!name) return name;
  const stripped = name.endsWith("Controller") ? name.slice(0, -"Controller".length) : name;
  return stripped.length > 0 ? stripped : name;
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Deterministic JSON serialization (sorted keys). */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map((v) => canonicalJson(v)).join(",") + "]";
  const obj = value as Record<string, unknown>;
  return "{" + Object.keys(obj).sort().map((k) => JSON.stringify(k) + ":" + canonicalJson(obj[k])).join(",") + "}";
}

function argVariableType(arg: ParsedArg): string {
  if (!arg.isList) return `${arg.gqlType}${arg.isNonNull ? "!" : ""}`;
  return `[${arg.gqlType}${arg.listElemNonNull ? "!" : ""}]${arg.isNonNull ? "!" : ""}`;
}

function buildTypeMaps(parsed: ParsedSchema): {
  typesByName: Map<string, ParsedType>;
  enumNames: Set<string>;
} {
  const typesByName = new Map<string, ParsedType>();
  const enumNames = new Set<string>();
  for (const t of parsed.types) {
    typesByName.set(t.name, t);
    if (t.kind === "enum") enumNames.add(t.name);
  }
  return { typesByName, enumNames };
}

function buildSelectionMap(
  parsed: ParsedSchema,
  typesByName: Map<string, ParsedType>,
  enumNames: Set<string>,
  scalarNames: ReadonlySet<string>,
): Map<string, string> {
  const build = (typeName: string, depth: number, visited: Set<string>): string => {
    if (depth > MAX_SELECTION_DEPTH) return "";
    if (visited.has(typeName)) return "";
    const type = typesByName.get(typeName);
    if (!type || type.kind === "enum") return "";
    const nextVisited = new Set(visited);
    nextVisited.add(typeName);
    const parts: string[] = [];
    for (const f of type.fields) {
      if (SKIP_METHODS.has(f.name)) continue;
      if (scalarNames.has(f.gqlType) || enumNames.has(f.gqlType)) {
        parts.push(f.name);
      } else {
        const nested = build(f.gqlType, depth + 1, nextVisited);
        if (nested) parts.push(`${f.name} { ${nested} }`);
      }
    }
    return parts.join(" ");
  };

  const map = new Map<string, string>();
  for (const op of parsed.operations) {
    if (!op.returnType) continue;
    if (scalarNames.has(op.returnType) || enumNames.has(op.returnType)) continue;
    const sel = build(op.returnType, 0, new Set());
    if (sel) map.set(op.name, sel);
  }
  return map;
}

/** v4.10.184: operatorFamily 由单源 scalarWires 派生（bigint→number 与 emit-ts/emit-arkts 口径一致）。 */
function operatorFamilyFor(
  gqlType: string,
  enumNames: Set<string>,
  scalarWires: Record<string, IrScalarWire> = DEFAULT_SCALAR_WIRES,
): IrQueryableEntityField["operatorFamily"] | null {
  if (enumNames.has(gqlType)) return "enum";
  switch (scalarWires[gqlType]) {
    case "string":
      return "string";
    case "number":
    case "bigint":
      return "number";
    case "decimal":
      return "decimal";
    case "date-time":
    case "date":
      return "date";
    case "boolean":
      return "boolean";
    default:
      return null;
  }
}

/**
 * v4.10.184 (R1 C1/R2-3): 标量完整性 fail-loud。
 * 1) schema 声明的每个标量必须已收录于默认标量注册表，或在 config.scalars 显式映射；
 * 2) 操作/字段引用的叶子类型必须定义于 types/enums/unions 或在标量映射中（避免 emitter 产出未定义 TS 类型）。
 */
function validateScalarCoverage(
  parsed: ParsedSchema,
  typesByName: Map<string, ParsedType>,
  enumNames: Set<string>,
  configScalarNames: ReadonlySet<string>,
): void {
  for (const name of (parsed.scalars ?? []).slice().sort()) {
    if (!KNOWN_SCALAR_NAMES.has(name) && !configScalarNames.has(name)) {
      throw new Error(
        `[tkwf-contract] schema 标量 '${name}' 未收录于默认标量映射且未在 config.scalars 显式映射 → fail-loud（避免 emitter 产出未定义 TS 类型）。` +
          `请在 @tkwf/tsclient 标量注册表补充或配置 config.scalars["${name}"]。`,
      );
    }
  }
  const unions = new Set(parsed.unions ?? []);
  const referenced = new Set<string>();
  for (const op of parsed.operations) {
    if (op.returnType) referenced.add(op.returnType);
    for (const arg of op.args) referenced.add(arg.gqlType);
  }
  for (const t of parsed.types) {
    for (const f of t.fields) referenced.add(f.gqlType);
  }
  for (const name of [...referenced].sort()) {
    if (!name || name.startsWith("__")) continue;
    if (
      typesByName.has(name) ||
      enumNames.has(name) ||
      unions.has(name) ||
      KNOWN_SCALAR_NAMES.has(name) ||
      configScalarNames.has(name)
    ) {
      continue;
    }
    throw new Error(
      `[tkwf-contract] schema 引用了未定义的类型/标量 '${name}'（既未定义于 schema types/enums/unions，也不在标量默认注册表或 config.scalars）→ fail-loud。`,
    );
  }
}

function buildQueryableEntities(
  parsed: ParsedSchema,
  typesByName: Map<string, ParsedType>,
  enumNames: Set<string>,
): IrQueryableEntity[] {
  const entities: IrQueryableEntity[] = [];
  const filterInputEntities = [...typesByName.keys()]
    .filter((name) => name.endsWith("FilterInput"))
    .map((name) => name.slice(0, -"FilterInput".length))
    .filter((name) => name.length > 0)
    .sort();

  for (const entityName of filterInputEntities) {
    const entityType = typesByName.get(entityName);
    if (!entityType || entityType.kind === "enum") continue;
    const fields: IrQueryableEntityField[] = [];
    for (const f of entityType.fields) {
      if (SKIP_METHODS.has(f.name)) continue;
      const family = operatorFamilyFor(f.gqlType, enumNames, DEFAULT_SCALAR_WIRES);
      if (family) fields.push({ name: f.name, gqlType: f.gqlType, operatorFamily: family });
    }
    if (fields.length === 0) continue;
    const connectionOps = parsed.operations.filter(
      (op) => op.kind === "query" && op.returnType === `${entityName}Connection`,
    );
    // P7 (R2 C-R2-1): 多候选不得 find-first 依赖声明顺序；全部列出 fail-loud。
    if (connectionOps.length > 1) {
      throw new Error(
        `[tkwf-contract] 可查询实体 '${entityName}' 存在多个返回 ${entityName}Connection 的 Query 操作（${connectionOps.map((op) => op.name).join(", ")}）→ 无法唯一确定 resolverField，fail-loud。`,
      );
    }
    const resolverField = connectionOps[0]?.name;
    // P7: resolverField 必须由 schema 连接字段权威给出（不猜 deriveResolverField 启发式）
    if (!resolverField) {
      throw new Error(
        `[tkwf-contract] 可查询实体 '${entityName}' 在 schema Query 中找不到返回 ${entityName}Connection 的连接字段（resolverField 缺失）。`,
      );
    }
    entities.push({
      name: entityName,
      resolverField,
      defaultFields: fields.map((f) => f.name),
      fields,
    });
  }
  return entities;
}

/**
 * v4.10.184: 从 queryableEntities 自动推导 VEntity 分组（resolverField 与 <Entity>_aggregate → 实体名）。
 * 显式 groupOverrides 与 api-contract controller 分组仍优先；推导键冲突 fail-loud。
 */
function buildDerivedEntityGroups(
  entities: IrQueryableEntity[],
  schemaOpNames: ReadonlySet<string>,
): Map<string, string> {
  const map = new Map<string, string>();
  const add = (field: string, serviceName: string): void => {
    const existing = map.get(field);
    if (existing !== undefined && existing !== serviceName) {
      throw new Error(
        `[tkwf-contract] queryableEntities 自动推导分组键冲突：操作 '${field}' 同时映射到 '${existing}' 与 '${serviceName}' → fail-loud。`,
      );
    }
    map.set(field, serviceName);
  };
  for (const entity of entities) {
    add(entity.resolverField, entity.name);
    const aggregateField = `${entity.name}_aggregate`;
    if (schemaOpNames.has(aggregateField)) add(aggregateField, entity.name);
  }
  return map;
}

function sortedRecord<T>(record: Record<string, T>): Record<string, T> {
  const out: Record<string, T> = {};
  for (const key of Object.keys(record).sort()) out[key] = record[key];
  return out;
}

function normalizeScalars(scalars: unknown): Record<string, string> | undefined {
  if (scalars === undefined) return undefined;
  if (scalars === null || typeof scalars !== "object" || Array.isArray(scalars)) {
    throw new Error("[tkwf-contract] config.scalars 必须是 标量名 → TS 类型 的对象。");
  }
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(scalars as Record<string, unknown>)) {
    if (typeof value !== "string" || !value.trim()) {
      throw new Error(`[tkwf-contract] config.scalars['${key}'] 必须是非空 TS 类型字符串。`);
    }
    out[key] = value;
  }
  return sortedRecord(out);
}

function normalizeDocConfig(doc: unknown): CodegenDocConfig | undefined {
  if (doc === undefined) return undefined;
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) {
    throw new Error("[tkwf-contract] config.doc 必须是对象。");
  }
  const raw = doc as Record<string, unknown>;
  const out: CodegenDocConfig = {};

  if (raw.domainName !== undefined) {
    if (typeof raw.domainName !== "string" || !raw.domainName.trim()) {
      throw new Error("[tkwf-contract] config.doc.domainName 必须是非空字符串。");
    }
    out.domainName = raw.domainName;
  }
  if (raw.ignoredFields !== undefined) {
    if (!Array.isArray(raw.ignoredFields) || raw.ignoredFields.some((f) => typeof f !== "string" || !f.trim())) {
      throw new Error("[tkwf-contract] config.doc.ignoredFields 必须是非空字符串数组。");
    }
    out.ignoredFields = [...(raw.ignoredFields as string[])];
  }
  if (raw.pageMapping !== undefined) {
    if (raw.pageMapping === null || typeof raw.pageMapping !== "object" || Array.isArray(raw.pageMapping)) {
      throw new Error("[tkwf-contract] config.doc.pageMapping 必须是 路由 → 操作数组 的对象。");
    }
    const pageMapping: Record<string, string[]> = {};
    for (const [route, ops] of Object.entries(raw.pageMapping as Record<string, unknown>)) {
      if (!route.trim()) throw new Error("[tkwf-contract] config.doc.pageMapping 存在空白路由键。");
      if (!Array.isArray(ops) || ops.some((o) => typeof o !== "string" || !o.trim())) {
        throw new Error(`[tkwf-contract] config.doc.pageMapping['${route}'] 必须是非空字符串数组。`);
      }
      pageMapping[route] = [...(ops as string[])];
    }
    out.pageMapping = pageMapping;
  }
  if (raw.blockingPages !== undefined) {
    if (raw.blockingPages === null || typeof raw.blockingPages !== "object" || Array.isArray(raw.blockingPages)) {
      throw new Error("[tkwf-contract] config.doc.blockingPages 必须是 操作名 → 路由 的对象。");
    }
    const blockingPages: Record<string, string> = {};
    for (const [opName, route] of Object.entries(raw.blockingPages as Record<string, unknown>)) {
      if (typeof route !== "string" || !route.trim()) {
        throw new Error(`[tkwf-contract] config.doc.blockingPages['${opName}'] 必须是非空字符串。`);
      }
      blockingPages[opName] = route;
    }
    out.blockingPages = sortedRecord(blockingPages);
  }
  if (raw.descriptions !== undefined) {
    if (raw.descriptions === null || typeof raw.descriptions !== "object" || Array.isArray(raw.descriptions)) {
      throw new Error("[tkwf-contract] config.doc.descriptions 必须是 操作名 → 说明 的对象。");
    }
    const descriptions: Record<string, string> = {};
    for (const [opName, desc] of Object.entries(raw.descriptions as Record<string, unknown>)) {
      if (typeof desc !== "string") {
        throw new Error(`[tkwf-contract] config.doc.descriptions['${opName}'] 必须是字符串。`);
      }
      descriptions[opName] = desc;
    }
    out.descriptions = sortedRecord(descriptions);
  }
  return out;
}

/**
 * 抽取语言无关契约 IR。
 * 缺文件由调用方负责；此处「字段值缺失/空白」硬失败（P7），不做启发式回退。
 */
export async function extractContractIR(options: ExtractContractOptions): Promise<ContractIR> {
  const { schemaText, apiContract, errorCodes, config = {} } = options;
  if (!schemaText || !schemaText.trim()) throw new Error("[tkwf-contract] schema 文本为空。");
  if (!apiContract || !Array.isArray(apiContract.controllers) || apiContract.controllers.length === 0) {
    throw new Error("[tkwf-contract] api-contract.json 为空或缺少 controllers（服务分组权威缺失 → fail-loud）。");
  }
  if (!errorCodes || !Array.isArray(errorCodes.codes) || errorCodes.codes.length === 0) {
    throw new Error("[tkwf-contract] error-codes.json 为空或缺少 codes。");
  }
  if (config.schemaVersion !== undefined && config.schemaVersion !== 1) {
    throw new Error(`[tkwf-contract] 不支持的 config.schemaVersion：${String(config.schemaVersion)}（仅支持 1）。`);
  }
  // S1 审核 MINOR-4: 契约源文档 schemaVersion 必校验（v2 = 增 exposeGraphQL / clientOnly）
  if (apiContract.schemaVersion !== 2) {
    throw new Error(
      `[tkwf-contract] 不支持的 api-contract.schemaVersion：${String(apiContract.schemaVersion)}（仅支持 2；请用新版框架重新导出 api-contract.json）→ fail-loud。`,
    );
  }
  if (errorCodes.schemaVersion !== 2) {
    throw new Error(
      `[tkwf-contract] 不支持的 error-codes.schemaVersion：${String(errorCodes.schemaVersion)}（仅支持 2；请用新版框架重新导出 error-codes.json）→ fail-loud。`,
    );
  }
  // S3 复审 S-1：IR.domain 必填非空（与 Dart parseContractIr 一致，消除跨仓分歧）
  const domain = options.domain ?? apiContract.domain;
  if (typeof domain !== "string" || !domain.trim()) {
    throw new Error(
      "[tkwf-contract] domain 必须是非空字符串（options.domain 或 api-contract.json 的 domain）→ fail-loud。",
    );
  }

  // 1. 构建权威服务分组映射（仅 exposeGraphQL=true 的方法可参与 GraphQL 操作 join，
  //    BLOCKER-1：禁止把 isExposed（GraphQL||REST）当 GraphQL 暴露；重复暴露 fail-loud）
  const exposedByField = new Map<string, { controller: ApiControllerLike; method: ApiControllerLike["methods"][number] }>();
  for (const controller of apiContract.controllers) {
    if (!controller?.name || !controller.name.trim()) {
      throw new Error("[tkwf-contract] api-contract 控制器 name 为空。");
    }
    for (const method of controller.methods ?? []) {
      const label = `控制器 '${controller.name}' 方法 '${method?.name ?? "?"}'`;
      if (typeof method?.exposeGraphQL !== "boolean") {
        throw new Error(`[tkwf-contract] ${label} 缺少 exposeGraphQL 布尔字段（旧版 api-contract.json，请重新导出）→ fail-loud。`);
      }
      const hasRestMethod = typeof method.restMethod === "string" && method.restMethod.trim().length > 0;
      const hasRestRoute = typeof method.restRoute === "string" && method.restRoute.trim().length > 0;
      if (hasRestMethod !== hasRestRoute) {
        throw new Error(
          `[tkwf-contract] ${label} REST 字段半缺失（restMethod='${method.restMethod ?? ""}' restRoute='${method.restRoute ?? ""}'）→ fail-loud。`,
        );
      }
      if (method.exposeGraphQL) {
        if (method.isExposed === false) {
          throw new Error(`[tkwf-contract] ${label} exposeGraphQL=true 但 isExposed=false（契约元数据矛盾）→ fail-loud。`);
        }
        if (!method.graphqlField || !method.graphqlField.trim()) {
          throw new Error(`[tkwf-contract] ${label} 暴露方法 graphqlField 为空 → fail-loud。`);
        }
        const existing = exposedByField.get(method.graphqlField);
        if (existing) {
          throw new Error(
            `[tkwf-contract] 重复 GraphQL 暴露字段 '${method.graphqlField}'：控制器 '${existing.controller.name}'（${existing.method.name}）与 '${controller.name}'（${method.name}）均声明 exposeGraphQL=true → fail-loud。`,
          );
        }
        exposedByField.set(method.graphqlField, { controller, method });
      }
    }
  }

  const parsed = await parseGraphQLSchema(schemaText);
  if (parsed.operations.length === 0) throw new Error("[tkwf-contract] schema 中无任何 Query/Mutation 操作。");

  const { typesByName, enumNames } = buildTypeMaps(parsed);
  const scalars = normalizeScalars(config.scalars);
  const configScalarNames = new Set(Object.keys(scalars ?? {}));
  validateScalarCoverage(parsed, typesByName, enumNames, configScalarNames);
  const effectiveScalarNames = new Set<string>([
    ...KNOWN_SCALAR_NAMES,
    ...(parsed.scalars ?? []),
    ...configScalarNames,
  ]);
  const selectionMap = buildSelectionMap(parsed, typesByName, enumNames, effectiveScalarNames);
  const queryableEntities = buildQueryableEntities(parsed, typesByName, enumNames);

  const exposure = config.exposureStatus ?? {};
  const groupOverrides = config.groupOverrides ?? {};
  const schemaOpNames = new Set(parsed.operations.map((o) => o.name));
  const derivedEntityGroups = buildDerivedEntityGroups(queryableEntities, schemaOpNames);
  for (const [field, serviceName] of Object.entries(groupOverrides)) {
    if (!schemaOpNames.has(field)) {
      throw new Error(`[tkwf-contract] config.groupOverrides['${field}'] 未命中任何 schema 操作 → fail-loud。`);
    }
    if (exposure[field] === "unexposed") {
      throw new Error(`[tkwf-contract] config.groupOverrides['${field}'] 与 exposureStatus='unexposed' 互斥 → fail-loud。`);
    }
    if (typeof serviceName !== "string" || !serviceName.trim()) {
      throw new Error(`[tkwf-contract] groupOverrides['${field}'] 服务分组名称为空 → fail-loud。`);
    }
  }
  const doc = normalizeDocConfig(config.doc);
  const exposureStatus = Object.keys(exposure).length > 0 ? sortedRecord(exposure) : undefined;
  const operations: IrOperation[] = [];
  for (const op of parsed.operations) {
    if (exposure[op.name] === "unexposed") continue;
    const override = groupOverrides[op.name];
    const exposed = exposedByField.get(op.name);
    const controller = exposed ? exposed.controller.name : undefined;
    const contractMethod = exposed?.method;
    const service =
      override ??
      (controller ? normalizeControllerName(controller) : derivedEntityGroups.get(op.name));
    if (!service) {
      throw new Error(
        `[tkwf-contract] 操作 '${op.name}' 缺少权威服务分组（api-contract exposed methods 未覆盖、无 groupOverrides 显式覆盖且非 queryableEntities 自动推导操作）→ fail-loud。`,
      );
    }
    const args: IrArg[] = op.args.map((a) => ({
      name: a.name,
      gqlType: a.gqlType,
      isNonNull: a.isNonNull,
      isList: a.isList,
      ...(a.listElemNonNull ? { listElemNonNull: true } : {}),
      ...(a.nestedList ? { nestedList: true as const } : {}),
      ...(a.defaultValue !== undefined ? { defaultValue: a.defaultValue } : {}),
      variableType: argVariableType(a),
    }));
    const variableTypes: Record<string, string> = {};
    for (const a of args) variableTypes[a.name] = a.variableType;

    // BLOCKER-1: REST 与分组复用同一选定（exposeGraphQL=true）控制器方法，不再跨控制器 find 首匹配；
    // 控制器级 module/subDomain 字段从 controller 读取（api-contract 中它们不在 method 上）。
    // v4.10.174 (ADR159 / R1 C3): method 与 bindings[].source 在生成期校验封闭集并归一规范拼写。
    const restMethod = contractMethod?.restMethod?.trim() ?? "";
    const restRoute = contractMethod?.restRoute?.trim() ?? "";
    let rest: IrRest | undefined;
    if (contractMethod && restMethod && restRoute) {
      const normalizedMethod = restMethod.toUpperCase();
      if (!IR_REST_METHODS.has(normalizedMethod)) {
        throw new Error(
          `[tkwf-contract] 操作 '${op.name}' REST 方法 '${restMethod}' 非法（仅支持 GET/POST/PUT/PATCH/DELETE）→ fail-loud。`,
        );
      }
      const bindings: IrRestBinding[] = (contractMethod.parameterBindings ?? []).map((b, index) => {
        if (typeof b?.name !== "string" || b.name.trim().length === 0) {
          throw new Error(
            `[tkwf-contract] 操作 '${op.name}' 参数绑定[${index}] 缺少非空 name → fail-loud。`,
          );
        }
        if (typeof b.wireName !== "string") {
          throw new Error(
            `[tkwf-contract] 操作 '${op.name}' 参数绑定 '${b.name}' 缺少字符串 wireName → fail-loud。`,
          );
        }
        const rawSource = typeof b.source === "string" ? b.source.trim() : "";
        const source = normalizeIrRestBindingSource(rawSource, op.name, b.name);
        if (b.isBodyWrapper !== undefined && typeof b.isBodyWrapper !== "boolean") {
          throw new Error(
            `[tkwf-contract] 操作 '${op.name}' 参数绑定 '${b.name}' isBodyWrapper 必须为布尔值（实际 ${typeof b.isBodyWrapper}）→ fail-loud。`,
          );
        }
        return {
          name: b.name,
          source,
          wireName: b.wireName,
          isBodyWrapper: b.isBodyWrapper === true,
        };
      });
      rest = {
        method: normalizedMethod as IrRestMethod,
        route: restRoute,
        moduleKey: exposed?.controller.moduleKey ?? "",
        moduleDefaultPrefix: exposed?.controller.moduleDefaultPrefix ?? "",
        ...(exposed?.controller.subDomain ? { subDomain: exposed.controller.subDomain } : {}),
        ...(exposed?.controller.subDomainRoutePrefix ? { subDomainRoutePrefix: exposed.controller.subDomainRoutePrefix } : {}),
        // 由已校验的 REST 端点字段派生（非硬编码）
        exposed: Boolean(restMethod && restRoute),
        bindings,
      };
    }

    operations.push({
      field: op.name,
      kind: op.kind,
      service,
      ...(controller ? { controller } : {}),
      args,
      returnType: op.returnType,
      returnIsList: op.returnIsList,
      returnIsNonNull: op.returnIsNonNull,
      ...(op.returnIsList && op.returnListElemNonNull ? { returnListElemNonNull: true } : {}),
      ...(op.nestedList ? { nestedList: true as const } : {}),
      ...(selectionMap.get(op.name) ? { selection: selectionMap.get(op.name) } : {}),
      variableTypes,
      ...(rest ? { rest } : {}),
      ...(op.description ? { description: op.description } : {}),
    });
  }

  const types: IrType[] = parsed.types
    .filter((t) => t.kind !== "enum")
    .map((t) => ({
      name: t.name,
      kind: t.kind as IrType["kind"],
      fields: t.fields.map((f: ParsedField) => ({
        name: f.name,
        gqlType: f.gqlType,
        isNonNull: f.isNonNull,
        isList: f.isList,
        ...(f.listElemNonNull ? { listElemNonNull: true } : {}),
        ...(f.nestedList ? { nestedList: true as const } : {}),
        isScalar: f.isScalar,
        ...(f.description ? { description: f.description } : {}),
      })),
      ...(t.oneOf ? { oneOf: true as const } : {}),
      ...(t.implements && t.implements.length > 0 ? { implements: t.implements } : {}),
      ...(t.description ? { description: t.description } : {}),
    }));
  const enums: IrEnum[] = parsed.types
    .filter((t) => t.kind === "enum")
    .map((t) => ({ name: t.name, values: t.enumValues ?? [] }));

  const seenSourceNames = new Set<string>();
  const seenSourceCodes = new Set<string>();
  const errorCodeList: IrErrorCode[] = errorCodes.codes.map((c, index) => {
    if (!c.name || !c.code) throw new Error("[tkwf-contract] error-codes 条目缺少 name/code。");
    if (seenSourceNames.has(c.name)) {
      throw new Error(
        `[tkwf-contract] error-codes.codes[${index}] 源错误码 name "${c.name}" 重复 → fail-loud。`,
      );
    }
    if (seenSourceCodes.has(c.code)) {
      throw new Error(
        `[tkwf-contract] error-codes.codes[${index}] 源错误码 code "${c.code}" 重复 → fail-loud。`,
      );
    }
    seenSourceNames.add(c.name);
    seenSourceCodes.add(c.code);
    if (c.category === "consumer") {
      throw new Error(
        `[tkwf-contract] error-codes 条目 "${c.code}" 使用保留 category "consumer"（仅 config.errorCodes 可声明消费方开放码）→ fail-loud。`,
      );
    }
    return {
      name: c.name,
      code: c.code,
      category: c.category ?? "business",
      description: c.description ?? "",
      defaultHandling: c.defaultHandling ?? "showMessage",
      ...(c.clientOnly === true ? { clientOnly: true } : {}),
    };
  });
  const extraErrorCodes = config.errorCodes;
  if (extraErrorCodes !== undefined && !Array.isArray(extraErrorCodes)) {
    throw new Error("[tkwf-contract] config.errorCodes 必须为字符串数组 → fail-loud。");
  }
  const canonicalCodes = new Set<string>([
    ...errorCodeList.map((c) => c.code),
    ...CLIENT_ONLY_ERROR_CODES,
  ]);
  const seenConsumerCodes = new Set<string>();
  const consumerCodePattern = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/;
  for (let i = 0; i < (extraErrorCodes?.length ?? 0); i++) {
    const raw = extraErrorCodes![i];
    if (typeof raw !== "string" || raw.trim().length === 0) {
      throw new Error(
        `[tkwf-contract] config.errorCodes[${i}] 必须为非空字符串（实际：${JSON.stringify(raw)}）→ fail-loud。`,
      );
    }
    const code = raw.trim();
    if (code.length > 128 || !consumerCodePattern.test(code)) {
      throw new Error(
        `[tkwf-contract] config.errorCodes[${i}] "${code}" 非法（须 SCREAMING_SNAKE_CASE 且长度 ≤128）→ fail-loud。`,
      );
    }
    if (seenConsumerCodes.has(code)) {
      throw new Error(`[tkwf-contract] config.errorCodes 存在重复开放码 "${code}" → fail-loud。`);
    }
    if (canonicalCodes.has(code)) {
      throw new Error(
        `[tkwf-contract] config.errorCodes "${code}" 与框架/客户端规范错误码冲突（开放业务码不得复用系统码）→ fail-loud。`,
      );
    }
    seenConsumerCodes.add(code);
    errorCodeList.push({
      name: code,
      code,
      category: "consumer",
      description: "消费方显式声明的开放业务码",
      defaultHandling: "showMessage",
    });
  }

  const schemaHash = "sha256:" + await sha256Hex(schemaText);
  const apiContractHash = "sha256:" + await sha256Hex(canonicalJson(apiContract));
  const errorCodesHash = "sha256:" + await sha256Hex(canonicalJson(errorCodes));
  const configHash = "sha256:" + await sha256Hex(canonicalJson(config));
  const contractHash = "sha256:" + await sha256Hex(
    canonicalJson({
      schema: schemaHash,
      apiContract: apiContractHash,
      errorCodes: errorCodesHash,
      config: configHash,
    }),
  );

  return {
    irSchemaVersion: 1,
    schemaVersion: 1,
    contractHash,
    schemaHash,
    domain,
    ...(scalars ? { scalars } : {}),
    scalarWires: { ...DEFAULT_SCALAR_WIRES },
    ...(doc ? { doc } : {}),
    ...(exposureStatus ? { exposureStatus } : {}),
    ...(parsed.unions && parsed.unions.length > 0 ? { unions: parsed.unions } : {}),
    operations,
    types,
    enums,
    queryableEntities,
    errorCodes: errorCodeList,
    manifest: {
      schemaVersion: 1,
      sourceHashes: { schema: schemaHash, apiContract: apiContractHash, errorCodes: errorCodesHash, config: configHash },
      operationCount: operations.length,
      typeCount: types.length,
      enumCount: enums.length,
      queryableEntityCount: queryableEntities.length,
      errorCodeCount: errorCodeList.length,
      operationNames: operations.map((o) => o.field).sort(),
    },
  };
}

/** 从 error-codes.json 生成 TS `error-codes.ts`（替代手抄产物；P2 单源）。
 * S1 审核 MINOR-1: 校验 TS 标识符/码格式/唯一性；clientOnly 码（NETWORK_ERROR）不进 SERVER_CODE_MAP。 */
export function renderTsErrorCodes(errorCodes: ErrorCodesLike): string {
  if (!errorCodes?.codes?.length) throw new Error("[tkwf-contract] error-codes 为空，无法生成 TS 常量。");
  const seenNames = new Set<string>();
  const seenCodes = new Set<string>();
  for (const c of errorCodes.codes) {
    if (!c?.name || !c?.code) throw new Error("[tkwf-contract] error-codes 条目缺少 name/code。");
    if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(c.name)) {
      throw new Error(`[tkwf-contract] error-codes name '${c.name}' 不是合法 TS 标识符 → fail-loud。`);
    }
    if (!/^[A-Z][A-Z0-9_]*$/.test(c.code)) {
      throw new Error(`[tkwf-contract] error-codes code '${c.code}' 格式非法（须为 UPPER_SNAKE_CASE）→ fail-loud。`);
    }
    if (seenNames.has(c.name)) throw new Error(`[tkwf-contract] error-codes 重复 name '${c.name}' → fail-loud。`);
    if (seenCodes.has(c.code)) throw new Error(`[tkwf-contract] error-codes 重复 code '${c.code}' → fail-loud。`);
    seenNames.add(c.name);
    seenCodes.add(c.code);
  }
  const lines: string[] = [
    "// <auto-generated/>",
    "// 自动生成，请勿手动修改（源：error-codes.json；工具：@tkwf/tsclient tkwf-contract）",
    "",
    "export const ErrorCodes = {",
  ];
  for (const c of errorCodes.codes) {
    lines.push(`  ${c.name}: ${JSON.stringify(c.code)},`);
  }
  lines.push("} as const;", "", "export type ErrorCode = (typeof ErrorCodes)[keyof typeof ErrorCodes];", "");
  lines.push("/** Maps server-side error codes to canonical ErrorCode（clientOnly 码不映射，如 NETWORK_ERROR） */");
  lines.push("export const SERVER_CODE_MAP: Record<string, ErrorCode> = {");
  for (const c of errorCodes.codes) {
    if (c.clientOnly === true) continue;
    lines.push(`  ${c.code}: ErrorCodes.${c.name},`);
  }
  lines.push("};", "");
  return lines.join("\n");
}
