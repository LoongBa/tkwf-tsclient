// v4.10.169 (ADR150 / S1): 共享契约抽取器——schema + api-contract + error-codes + config → contract.ir.json
// 唯一允许解析 schema / 推导分组、selection、variableTypes、queryableEntities 的位置（P2）。
import {
  parseGraphQLSchema,
  type ParsedSchema,
  type ParsedType,
  type ParsedField,
  type ParsedArg,
} from "./schema-parser.js";

export interface IrArg {
  name: string;
  gqlType: string;
  isNonNull: boolean;
  isList: boolean;
  listElemNonNull?: boolean;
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
  selection?: string;
  variableTypes: Record<string, string>;
  rest?: IrRest;
  description?: string;
}

export interface IrRest {
  method: string;
  route: string;
  moduleKey: string;
  moduleDefaultPrefix: string;
  subDomain?: string;
  subDomainRoutePrefix?: string;
  exposed: boolean;
  bindings: Array<{ name: string; source: string; wireName: string; isBodyWrapper: boolean }>;
}

export interface IrField {
  name: string;
  gqlType: string;
  isNonNull: boolean;
  isList: boolean;
  isScalar: boolean;
  description?: string;
}

export interface IrType {
  name: string;
  kind: "object" | "interface" | "input";
  fields: IrField[];
  description?: string;
}

export interface IrEnum {
  name: string;
  values: string[];
}

export interface IrQueryableEntityField {
  name: string;
  gqlType: string;
  operatorFamily: "string" | "number" | "date" | "boolean" | "enum";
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
  domain?: string;
  /** 标量 → TS 类型覆盖（消费方 config.scalars；emitter 在默认映射之上合并） */
  scalars?: Record<string, string>;
  /** 文档渲染配置（消费方 config.doc；进入 IR 以保持 emitter 只读 IR） */
  doc?: CodegenDocConfig;
  /** 暴露状态清单（消费方 config.exposureStatus；供文档缺口表使用） */
  exposureStatus?: Record<string, IrExposureStatus>;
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

export interface ApiContractLike {
  schemaVersion?: number;
  sourceHash?: string;
  domain?: string;
  controllers: Array<{
    name: string;
    methods: Array<{
      name: string;
      graphqlField: string;
      isExposed: boolean;
      apiType?: string;
      restMethod?: string;
      restRoute?: string;
      moduleKey?: string;
      moduleDefaultPrefix?: string;
      subDomain?: string;
      subDomainRoutePrefix?: string;
      parameterBindings?: Array<{ name: string; source: string; wireName: string; isBodyWrapper?: boolean }>;
    }>;
  }>;
}

export interface ErrorCodesLike {
  schemaVersion?: number;
  sourceHash?: string;
  codes: Array<{ name: string; code: string; category?: string; description?: string; defaultHandling?: string }>;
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

const SCALAR_NAMES = new Set([
  "String", "Int", "Float", "Boolean", "ID",
  "Long", "DateTime", "LocalDate", "Decimal", "UUID", "URL", "Url", "Byte", "JSON", "Short", "Any",
]);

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
      if (SCALAR_NAMES.has(f.gqlType) || enumNames.has(f.gqlType)) {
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
    if (SCALAR_NAMES.has(op.returnType) || enumNames.has(op.returnType)) continue;
    const sel = build(op.returnType, 0, new Set());
    if (sel) map.set(op.name, sel);
  }
  return map;
}

function operatorFamilyFor(gqlType: string, enumNames: Set<string>): IrQueryableEntityField["operatorFamily"] | null {
  if (enumNames.has(gqlType)) return "enum";
  switch (gqlType) {
    case "String": case "ID": case "Url": case "URL": case "UUID":
      return "string";
    case "Int": case "Float": case "Decimal": case "Long": case "Byte": case "Short":
      return "number";
    case "DateTime": case "LocalDate":
      return "date";
    case "Boolean":
      return "boolean";
    default:
      return null;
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
      const family = operatorFamilyFor(f.gqlType, enumNames);
      if (family) fields.push({ name: f.name, gqlType: f.gqlType, operatorFamily: family });
    }
    if (fields.length === 0) continue;
    const connectionOp = parsed.operations.find(
      (op) => op.kind === "query" && op.returnType === `${entityName}Connection`,
    );
    const resolverField = connectionOp?.name;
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

  // 1. 构建权威服务分组映射（controller.Name / config.groupOverrides 显式覆盖）
  const controllerByField = new Map<string, string>();
  for (const controller of apiContract.controllers) {
    if (!controller?.name || !controller.name.trim()) {
      throw new Error("[tkwf-contract] api-contract 控制器 name 为空。");
    }
    for (const method of controller.methods ?? []) {
      if (!method?.graphqlField || !method.graphqlField.trim()) {
        if (method?.isExposed) {
          throw new Error(`[tkwf-contract] 控制器 '${controller.name}' 暴露方法 '${method?.name ?? "?"}' 的 graphqlField 为空。`);
        }
        continue;
      }
      if (method.isExposed !== false) {
        controllerByField.set(method.graphqlField, controller.name);
      }
    }
  }

  const parsed = await parseGraphQLSchema(schemaText);
  if (parsed.operations.length === 0) throw new Error("[tkwf-contract] schema 中无任何 Query/Mutation 操作。");

  const { typesByName, enumNames } = buildTypeMaps(parsed);
  const selectionMap = buildSelectionMap(parsed, typesByName, enumNames);

  const exposure = config.exposureStatus ?? {};
  const groupOverrides = config.groupOverrides ?? {};
  for (const [field, serviceName] of Object.entries(groupOverrides)) {
    if (typeof serviceName !== "string" || !serviceName.trim()) {
      throw new Error(`[tkwf-contract] groupOverrides['${field}'] 服务分组名称为空 → fail-loud。`);
    }
  }
  const scalars = normalizeScalars(config.scalars);
  const doc = normalizeDocConfig(config.doc);
  const exposureStatus = Object.keys(exposure).length > 0 ? sortedRecord(exposure) : undefined;
  const operations: IrOperation[] = [];
  for (const op of parsed.operations) {
    if (exposure[op.name] === "unexposed") continue;
    const override = groupOverrides[op.name];
    const controller = controllerByField.get(op.name);
    const service = override ?? (controller ? normalizeControllerName(controller) : undefined);
    if (!service) {
      throw new Error(
        `[tkwf-contract] 操作 '${op.name}' 缺少权威服务分组（api-contract exposed methods 未覆盖且无 groupOverrides 显式覆盖）→ fail-loud。`,
      );
    }
    const args: IrArg[] = op.args.map((a) => ({
      name: a.name,
      gqlType: a.gqlType,
      isNonNull: a.isNonNull,
      isList: a.isList,
      ...(a.listElemNonNull ? { listElemNonNull: true } : {}),
      ...(a.defaultValue !== undefined ? { defaultValue: a.defaultValue } : {}),
      variableType: argVariableType(a),
    }));
    const variableTypes: Record<string, string> = {};
    for (const a of args) variableTypes[a.name] = a.variableType;

    const contractMethod = apiContract.controllers
      .flatMap((c) => (c.methods ?? []).map((m) => ({ controller: c, method: m })))
      .find((x) => x.method.graphqlField === op.name)?.method;
    const rest: IrRest | undefined = contractMethod && (contractMethod.restMethod || contractMethod.restRoute)
      ? {
          method: contractMethod.restMethod ?? "",
          route: contractMethod.restRoute ?? "",
          moduleKey: contractMethod.moduleKey ?? "",
          moduleDefaultPrefix: contractMethod.moduleDefaultPrefix ?? "",
          ...(contractMethod.subDomain ? { subDomain: contractMethod.subDomain } : {}),
          ...(contractMethod.subDomainRoutePrefix ? { subDomainRoutePrefix: contractMethod.subDomainRoutePrefix } : {}),
          exposed: true,
          bindings: (contractMethod.parameterBindings ?? []).map((b) => ({
            name: b.name,
            source: b.source,
            wireName: b.wireName,
            isBodyWrapper: b.isBodyWrapper === true,
          })),
        }
      : undefined;

    operations.push({
      field: op.name,
      kind: op.kind,
      service,
      ...(controller ? { controller } : {}),
      args,
      returnType: op.returnType,
      returnIsList: op.returnIsList,
      returnIsNonNull: op.returnIsNonNull,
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
        isScalar: f.isScalar,
        ...(f.description ? { description: f.description } : {}),
      })),
      ...(t.description ? { description: t.description } : {}),
    }));
  const enums: IrEnum[] = parsed.types
    .filter((t) => t.kind === "enum")
    .map((t) => ({ name: t.name, values: t.enumValues ?? [] }));

  const queryableEntities = buildQueryableEntities(parsed, typesByName, enumNames);

  const errorCodeList: IrErrorCode[] = errorCodes.codes.map((c) => {
    if (!c.name || !c.code) throw new Error("[tkwf-contract] error-codes 条目缺少 name/code。");
    return {
      name: c.name,
      code: c.code,
      category: c.category ?? "business",
      description: c.description ?? "",
      defaultHandling: c.defaultHandling ?? "showMessage",
    };
  });
  for (const extra of config.errorCodes ?? []) {
    if (typeof extra !== "string" || !extra.trim()) continue;
    if (!errorCodeList.some((c) => c.code === extra)) {
      errorCodeList.push({
        name: extra,
        code: extra,
        category: "consumer",
        description: "消费方显式声明的开放业务码",
        defaultHandling: "showMessage",
      });
    }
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
    ...(((options.domain ?? apiContract.domain) != null) ? { domain: options.domain ?? apiContract.domain } : {}),
    ...(scalars ? { scalars } : {}),
    ...(doc ? { doc } : {}),
    ...(exposureStatus ? { exposureStatus } : {}),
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

/** 从 error-codes.json 生成 TS `error-codes.ts`（替代手抄产物；P2 单源）。 */
export function renderTsErrorCodes(errorCodes: ErrorCodesLike): string {
  if (!errorCodes?.codes?.length) throw new Error("[tkwf-contract] error-codes 为空，无法生成 TS 常量。");
  const lines: string[] = [
    "// <auto-generated/>",
    "// 自动生成，请勿手动修改（源：error-codes.json；工具：@tkwf/tsclient tkwf-contract）",
    "",
    "export const ErrorCodes = {",
  ];
  for (const c of errorCodes.codes) {
    if (!c.name || !c.code) throw new Error("[tkwf-contract] error-codes 条目缺少 name/code。");
    lines.push(`  ${c.name}: ${JSON.stringify(c.code)},`);
  }
  lines.push("} as const;", "", "export type ErrorCode = (typeof ErrorCodes)[keyof typeof ErrorCodes];", "");
  lines.push("/** Maps server-side error codes to canonical ErrorCode */");
  lines.push("export const SERVER_CODE_MAP: Record<string, ErrorCode> = {");
  for (const c of errorCodes.codes) {
    lines.push(`  ${c.code}: ErrorCodes.${c.name},`);
  }
  lines.push("};", "");
  return lines.join("\n");
}
