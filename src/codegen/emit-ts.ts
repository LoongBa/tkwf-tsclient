// v4.10.169 (ADR150 / S1.3): IR → ts-client.g.ts emitter
// 只消费 contract.ir.json，不再解析 schema、不再推导分组/默认字段/selection（P2 单一事实源）。
import type {
  ContractIR,
  IrOperation,
  IrQueryableEntity,
  IrQueryableEntityField,
  IrScalarWire,
  IrType,
} from "./extract.js";
import { DEFAULT_SCALAR_WIRES, TS_SCALAR_MAP } from "./scalar-registry.js";
import { ENUM_META_TYPE } from "../query-builder-types.js";

export { TS_SCALAR_MAP } from "./scalar-registry.js";

const SKIP_TYPES = new Set(["Mutation", "Query", "Subscription"]);
const SKIP_METHODS = new Set(["toDto", "toEntity", "applyToEntity"]);
const MAX_TYPE_DEPTH = 6;

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** PascalCase 首字母（与旧 gen-ts-client `pascalCase` 同义） */
export function pascalCase(name: string): string {
  if (!name) return "";
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export function buildScalarMap(ir: Pick<ContractIR, "scalars">): Record<string, string> {
  return { ...TS_SCALAR_MAP, ...(ir.scalars ?? {}) };
}

const SCALAR_WIRE_VALUES: ReadonlySet<string> = new Set([
  "string", "number", "bigint", "boolean", "decimal", "date-time", "date", "any",
]);

/** v4.10.180 (ADR162): 校验 scalarWires（缺省回退同源 DEFAULT_SCALAR_WIRES，仅兼容测试/旧 IR；实际 extract 必带全量）。 */
function resolveScalarWires(ir: ContractIR): Record<string, IrScalarWire> {
  const raw = (ir as unknown as { scalarWires?: unknown }).scalarWires;
  if (raw === undefined) return DEFAULT_SCALAR_WIRES;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("[tkwf-contract] IR scalarWires 必须为对象 → fail-loud。");
  }
  const record = raw as Record<string, unknown>;
  const expectedKeys = Object.keys(DEFAULT_SCALAR_WIRES);
  for (const key of expectedKeys) {
    if (!Object.prototype.hasOwnProperty.call(record, key)) {
      throw new Error(`[tkwf-contract] IR scalarWires 缺少已知标量 "${key}" → fail-loud。`);
    }
  }
  for (const key of Object.keys(record)) {
    if (!Object.prototype.hasOwnProperty.call(DEFAULT_SCALAR_WIRES, key)) {
      throw new Error(`[tkwf-contract] IR scalarWires 含未知标量 "${key}" → fail-loud。`);
    }
    const value = record[key];
    if (typeof value !== "string" || !SCALAR_WIRE_VALUES.has(value)) {
      throw new Error(`[tkwf-contract] IR scalarWires.${key} 非法（${JSON.stringify(value)}）→ fail-loud。`);
    }
  }
  return record as Record<string, IrScalarWire>;
}

function expectedOperatorFamily(
  gqlType: string,
  enumNames: Set<string>,
  scalarWires: Record<string, IrScalarWire>,
): IrQueryableEntityField["operatorFamily"] | null {
  if (enumNames.has(gqlType)) return "enum";
  const wire = scalarWires[gqlType];
  switch (wire) {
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

function assertIrForEmit(ir: ContractIR): void {
  if (!ir || ir.irSchemaVersion !== 1) {
    throw new Error("[tkwf-contract] 不支持的 IR（irSchemaVersion 必须为 1）。");
  }
  if (!Array.isArray(ir.operations) || ir.operations.length === 0) {
    throw new Error("[tkwf-contract] IR operations 为空，无法生成 TS 客户端。");
  }
  if (typeof ir.contractHash !== "string" || !ir.contractHash.trim()) {
    throw new Error("[tkwf-contract] IR 缺少 contractHash（请重新 extract）。");
  }
  if (!Array.isArray(ir.types)) {
    throw new Error("[tkwf-contract] IR types 缺失。");
  }
  if (!Array.isArray(ir.enums)) {
    throw new Error("[tkwf-contract] IR enums 缺失。");
  }
  if (!Array.isArray(ir.queryableEntities)) {
    throw new Error("[tkwf-contract] IR queryableEntities 缺失。");
  }
  for (const op of ir.operations) {
    if (!op || typeof op.field !== "string" || !op.field.trim()) {
      throw new Error("[tkwf-contract] IR 存在缺少 field 的操作 → fail-loud。");
    }
    if (typeof op.service !== "string" || !op.service.trim()) {
      throw new Error(`[tkwf-contract] IR 操作 '${op.field}' 缺少权威服务分组 service → fail-loud。`);
    }
    if (op.kind !== "query" && op.kind !== "mutation") {
      throw new Error(`[tkwf-contract] IR 操作 '${op.field}' kind 非法：${String(op.kind)}`);
    }
    if (!Array.isArray(op.args)) {
      throw new Error(`[tkwf-contract] IR 操作 '${op.field}' args 缺失。`);
    }
  }
}

interface GeneratedInterface {
  typeName: string;
  body: string;
}

/**
 * 渲染 TS 类型（S1 审核 MAJOR-2）：完整保留 GraphQL 两层可空性。
 * - 列表外层可空 → `Array<T> | null`
 * - 列表元素可空（缺 listElemNonNull 的 `[T]`）→ `Array<T | null>`
 * - 两者组合 → `Array<T | null> | null`
 */
function renderTsTypeValue(
  resolved: string,
  isList: boolean,
  isNonNull: boolean,
  listElemNonNull: boolean | undefined,
): string {
  let type: string;
  if (isList) {
    const elem = listElemNonNull ? resolved : `${resolved} | null`;
    type = `Array<${elem}>`;
  } else {
    type = resolved;
  }
  return isNonNull ? type : `${type} | null`;
}

/**
 * 复刻旧 gen-ts-client 的可达类型生成规则（BFS）：
 * - 标量过滤输入 → OperationFilterInput<T> 别名
 * - *EnumOperationFilterInput → EnumOperationFilterInput<string>
 * - String/BooleanOperationFilterInput、PageInfo → 跳过（SDK 提供）
 * - *Connection → Connection<Node, Edge>；*Edge → Edge<Node>
 * - 其余（type/input）→ export interface，字段类型由可达解析结果渲染
 */
function generateSchemaTypes(
  ir: ContractIR,
  scalarMap: Record<string, string>,
): { generatedInterfaces: GeneratedInterface[]; interfaceNames: Set<string> } {
  const typesByName = new Map<string, IrType>();
  for (const t of ir.types) typesByName.set(t.name, t);
  const enumNames = new Set(ir.enums.map((e) => e.name));
  const unionNames = new Set(ir.unions ?? []);

  const enqueued = new Set<string>();
  const queue: Array<{ typeName: string; depth: number }> = [];
  const generatedInterfaces: GeneratedInterface[] = [];

  const enqueue = (typeName: string, depth: number): void => {
    if (enqueued.has(typeName)) return;
    enqueued.add(typeName);
    queue.push({ typeName, depth });
  };

  const resolveType = (typeName: string, depth: number): string | null => {
    if (!typeName || typeName.startsWith("__")) return null;
    if (SKIP_TYPES.has(typeName)) return null;
    if (scalarMap[typeName]) return scalarMap[typeName];
    if (enumNames.has(typeName)) return "string";
    if (unionNames.has(typeName)) {
      throw new Error(
        `[tkwf-contract] IR 引用 union 类型 '${typeName}'，TS emitter 不支持 union 类型 → fail-loud（请改用 ArkTS emitter 或拆分 IR）。`,
      );
    }
    if (depth >= MAX_TYPE_DEPTH) return null;
    if (!typesByName.has(typeName)) {
      throw new Error(
        `[tkwf-contract] IR 引用未定义类型/标量 '${typeName}'（既不在 scalarMap 也不在 IR types/enums）→ fail-loud（请在 @tkwf/tsclient 标量映射表补充或重新 extract）。`,
      );
    }
    enqueue(typeName, depth);
    return typeName;
  };

  const generateBody = (typeName: string, depth: number): string[] => {
    if (
      typeName === "LongOperationFilterInput" ||
      typeName === "IntOperationFilterInput" ||
      typeName === "DecimalOperationFilterInput"
    ) {
      return [`export type ${typeName} = OperationFilterInput<number>;`];
    }
    if (typeName === "DateTimeOperationFilterInput" || typeName === "LocalDateOperationFilterInput") {
      return [`export type ${typeName} = OperationFilterInput<string>;`];
    }
    if (typeName === "StringOperationFilterInput" || typeName === "BooleanOperationFilterInput") {
      return [];
    }
    if (/^\w+EnumOperationFilterInput$/.test(typeName)) {
      return [`export type ${typeName} = EnumOperationFilterInput<string>;`];
    }

    if (/^(\w+)Connection$/.test(typeName)) {
      const type = typesByName.get(typeName);
      if (type) {
        const nodesField = type.fields.find((f) => f.name === "nodes");
        const edgesField = type.fields.find((f) => f.name === "edges");
        if (
          nodesField &&
          edgesField &&
          nodesField.isList &&
          edgesField.isList &&
          /^\w+Edge$/.test(edgesField.gqlType)
        ) {
          resolveType(edgesField.gqlType, depth + 1);
          resolveType(nodesField.gqlType, depth + 1);
          return [`export type ${typeName} = Connection<${nodesField.gqlType}, ${edgesField.gqlType}>;`];
        }
      }
    }

    if (/^(\w+)Edge$/.test(typeName)) {
      const type = typesByName.get(typeName);
      if (type) {
        const nodeField = type.fields.find((f) => f.name === "node");
        if (nodeField && !nodeField.isList) {
          resolveType(nodeField.gqlType, depth + 1);
          return [`export type ${typeName} = Edge<${nodeField.gqlType}>;`];
        }
      }
    }

    if (typeName === "PageInfo") return [];

    const type = typesByName.get(typeName);
    if (!type) return [];
    const fields = type.fields.filter((f) => !SKIP_METHODS.has(f.name));
    if (fields.length === 0) return [];

    const bodyLines: string[] = [`export interface ${typeName} {`];
    for (const f of fields) {
      const resolved = resolveType(f.gqlType, depth + 1);
      if (f.gqlType === "Decimal") {
        // v4.10.181 (ADR163): Decimal 字段精确元数据标记（单行 JSDoc，紧邻属性前、同缩进）——
        // tsclient-mock gen-mock-handlers 消费为 kind:"decimal"，不再依赖字段名启发式。
        bodyLines.push("  /** @tkwf/decimal */");
      }
      if (resolved) {
        const tsType = renderTsTypeValue(resolved, f.isList, f.isNonNull, f.listElemNonNull);
        bodyLines.push(`  ${f.name}: ${tsType};`);
      } else {
        bodyLines.push(`  ${f.name}: unknown;`);
      }
    }
    bodyLines.push("}");
    return bodyLines;
  };

  // 种子：全部操作的返回类型 + 命名参数类型（保持 IR 操作顺序，Set 去重）
  const returnTypeQueue = new Set<string>();
  for (const op of ir.operations) {
    if (op.returnType && !scalarMap[op.returnType] && !SKIP_TYPES.has(op.returnType)) {
      returnTypeQueue.add(op.returnType);
    }
    for (const arg of op.args) {
      if (arg.gqlType && !scalarMap[arg.gqlType]) returnTypeQueue.add(arg.gqlType);
    }
  }
  for (const typeName of returnTypeQueue) enqueue(typeName, 0);

  const seen = new Set<string>();
  while (queue.length > 0) {
    const item = queue.shift()!;
    if (seen.has(item.typeName)) continue;
    seen.add(item.typeName);
    const body = generateBody(item.typeName, item.depth);
    if (body.length > 0) {
      generatedInterfaces.push({ typeName: item.typeName, body: body.join("\n") });
    }
  }

  return {
    generatedInterfaces,
    interfaceNames: new Set(generatedInterfaces.map((g) => g.typeName)),
  };
}

interface GeneratedArgInterface {
  argTypeName: string;
  body: string;
}

function generateArgInterfaces(
  operations: IrOperation[],
  scalarMap: Record<string, string>,
  enumNames: Set<string>,
  schemaTypeNames: ReadonlySet<string>,
  unionNames: ReadonlySet<string>,
): { argInterfaces: GeneratedArgInterface[]; argTypeNameSet: Set<string> } {
  const argTypeNameSet = new Set<string>();
  const argInterfaces: GeneratedArgInterface[] = [];

  for (const op of operations) {
    if (op.args.length === 0) continue;
    const hasNamedTypes = op.args.some(
      (a) => !scalarMap[a.gqlType] && !enumNames.has(a.gqlType),
    );
    if (!hasNamedTypes) continue;

    const argTypeName = `${pascalCase(op.field)}Args`;
    if (argTypeNameSet.has(argTypeName)) continue;
    argTypeNameSet.add(argTypeName);

    const bodyLines: string[] = [`export interface ${argTypeName} {`];
    for (const a of op.args) {
      if (!scalarMap[a.gqlType] && !enumNames.has(a.gqlType) && unionNames.has(a.gqlType)) {
        throw new Error(
          `[tkwf-contract] IR 操作 '${op.field}' 参数 '${a.name}' 引用 union 类型 '${a.gqlType}'，TS emitter 不支持 union 类型 → fail-loud。`,
        );
      }
      if (!scalarMap[a.gqlType] && !enumNames.has(a.gqlType) && !schemaTypeNames.has(a.gqlType)) {
        throw new Error(
          `[tkwf-contract] IR 操作 '${op.field}' 参数 '${a.name}' 引用未定义类型/标量 '${a.gqlType}'（既不在 scalarMap/枚举也不在 IR types）→ fail-loud。`,
        );
      }
      const resolved =
        scalarMap[a.gqlType] ?? (enumNames.has(a.gqlType) ? "string" : a.gqlType);
      const tsType = renderTsTypeValue(resolved, a.isList, a.isNonNull, a.listElemNonNull);
      bodyLines.push(`  ${a.name}${a.isNonNull ? "" : "?"}: ${tsType};`);
    }
    bodyLines.push("}");
    argInterfaces.push({ argTypeName, body: bodyLines.join("\n") });
  }

  return { argInterfaces, argTypeNameSet };
}

function operatorTypeFor(family: IrQueryableEntityField["operatorFamily"]): string {
  switch (family) {
    case "string":
      return "StringFieldOperators";
    case "enum":
      return "EnumFieldOperators";
    case "number":
      return "NumberFieldOperators";
    case "decimal":
      return "DecimalFieldOperators";
    case "date":
      return "DateFieldOperators";
    case "boolean":
      return "BooleanFieldOperators";
    default:
      throw new Error(`[tkwf-contract] 未知 operatorFamily：${String(family)}`);
  }
}

function renderEntityQueryBuilder(
  entity: IrQueryableEntity,
  scalarWires: Record<string, IrScalarWire>,
  enumNames: Set<string>,
): string {
  if (!entity.fields || entity.fields.length === 0) {
    throw new Error(`[tkwf-contract] 可查询实体 '${entity.name}' fields 为空 → fail-loud。`);
  }
  const expectedFamilies = entity.fields.map((f) => {
    const expected = expectedOperatorFamily(f.gqlType, enumNames, scalarWires);
    if (!expected) {
      throw new Error(`[tkwf-contract] 可查询实体 '${entity.name}' 字段 '${f.name}' 类型 '${f.gqlType}' 在 scalarWires 中无操作符族 → fail-loud。`);
    }
    if (f.operatorFamily !== expected) {
      throw new Error(`[tkwf-contract] 可查询实体 '${entity.name}' 字段 '${f.name}' operatorFamily '${f.operatorFamily}' 与 scalarWires 不一致（期望 '${expected}'，gqlType=${f.gqlType}）→ fail-loud。`);
    }
    return expected;
  });
  const fieldsInterface = [
    `export interface ${entity.name}Fields {`,
    ...entity.fields.map(
      (f, i) => `  ${f.name}: ${operatorTypeFor(expectedFamilies[i])}<${entity.name}Fields>;`,
    ),
    `}`,
  ].join("\n");

  const selectFields = `export type ${entity.name}SelectFields = SelectFieldsOf<${entity.name}Fields>;`;
  const orderByFields = `export type ${entity.name}OrderByFields = OrderByFieldsOf<${entity.name}Fields>;`;
  const defaultFieldsList = entity.defaultFields.map((f) => `"${f}"`).join(", ");

  if (!entity.resolverField || !entity.resolverField.trim()) {
    throw new Error(`[tkwf-contract] 可查询实体 '${entity.name}' 缺少 resolverField → fail-loud。`);
  }
  // S1 审核 MAJOR-1: 显式传 IR resolverField（registry 元数据），运行期不再回落 deriveResolverField 启发式
  const qbClass = [
    `export class ${entity.name}QueryBuilder extends QueryBuilderBase<`,
    `  ${entity.name},`,
    `  ${entity.name}Fields,`,
    `  ${entity.name}OrderByFields,`,
    `  ${entity.name}SelectFields`,
    `> {`,
    `  protected defaultFields(): string[] {`,
    `    return [${defaultFieldsList}];`,
    `  }`,
    ``,
    `  protected createFieldsProxy(): ${entity.name}Fields {`,
    `    return this.createFieldsProxyFrom<${entity.name}Fields>({`,
    ...entity.fields.map(
      (f) => `      ${f.name}: ${JSON.stringify(f.operatorFamily === "enum" ? ENUM_META_TYPE : f.gqlType)},`,
    ),
    `    });`,
    `  }`,
    `}`,
    ``,
    `registerQueryBuilder("${entity.name}", (transport, field, sessionKey) =>`,
    `  new ${entity.name}QueryBuilder(transport, field, sessionKey), ${JSON.stringify(entity.resolverField)});`,
  ].join("\n");

  return [fieldsInterface, selectFields, orderByFields, qbClass].join("\n\n");
}

function formatFieldEntry(fieldName: string, type: "query" | "mutation", pad: number): string {
  return `  ${fieldName.padEnd(pad)}: { field: '${fieldName}', type: '${type}' } as const,`;
}

function formatArgValue(a: IrOperation["args"][number]): string {
  return a.variableType;
}

const CONSUMER_ERROR_CODE_PATTERN = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/;

function consumerPascalName(code: string): string {
  return code
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join("");
}

interface ConsumerErrorCodeEntry {
  name: string;
  code: string;
}

function collectConsumerErrorCodes(
  ir: ContractIR,
  topLevelSymbols: Set<string>,
): ConsumerErrorCodeEntry[] {
  const raw = (ir.errorCodes ?? []).filter((entry) => entry.category === "consumer");
  if (raw.length === 0) return [];
  if (topLevelSymbols.has("ContractErrorCodes")) {
    throw new Error(
      '[tkwf-contract] 领域类型/生成符号已含 "ContractErrorCodes"，与开放错误码常量冲突（config.errorCodes）→ fail-loud。',
    );
  }
  const sorted = raw
    .slice()
    .sort((a, b) => compareText(a.code, b.code));
  const seenCodes = new Set<string>();
  const seenNames = new Map<string, string>();
  const out: ConsumerErrorCodeEntry[] = [];
  for (const entry of sorted) {
    const code = entry.code;
    if (
      typeof code !== "string" ||
      code.length > 128 ||
      !CONSUMER_ERROR_CODE_PATTERN.test(code)
    ) {
      throw new Error(
        `[tkwf-contract] IR 开放错误码 "${String(code)}" 非法（须 SCREAMING_SNAKE_CASE 且长度 ≤128）→ fail-loud。`,
      );
    }
    if (seenCodes.has(code)) {
      throw new Error(`[tkwf-contract] IR 开放错误码存在重复 "${code}" → fail-loud。`);
    }
    seenCodes.add(code);
    const name = consumerPascalName(code);
    const previous = seenNames.get(name);
    if (previous !== undefined) {
      throw new Error(
        `[tkwf-contract] 开放错误码 "${previous}" 与 "${code}" 派生标识符冲突（${name}）→ fail-loud。`,
      );
    }
    seenNames.set(name, code);
    out.push({ name, code });
  }
  return out;
}

/** 渲染 ts-client.g.ts（确定性，无时间戳；头部写复合 contractHash）。 */
export function renderTsClient(ir: ContractIR): string {
  assertIrForEmit(ir);

  const scalarMap = buildScalarMap(ir);
  const scalarWires = resolveScalarWires(ir);
  if (scalarWires.Decimal === "decimal" && scalarMap.Decimal !== "string") {
    throw new Error(`[tkwf-contract] config.scalars.Decimal 必须为 string（scalarWires.Decimal=decimal，Decimal 输出字符串线形态）→ fail-loud。`);
  }
  const enumNames = new Set(ir.enums.map((e) => e.name));
  const operations = ir.operations;
  const queryOps = operations.filter((o) => o.kind === "query");
  const mutationOps = operations.filter((o) => o.kind === "mutation");

  const { generatedInterfaces, interfaceNames } = generateSchemaTypes(ir, scalarMap);
  const schemaTypeNames = new Set<string>([
    ...ir.types.map((t) => t.name),
    ...ir.enums.map((e) => e.name),
  ]);
  const unionNames = new Set(ir.unions ?? []);
  const { argInterfaces, argTypeNameSet } = generateArgInterfaces(operations, scalarMap, enumNames, schemaTypeNames, unionNames);

  const lines: string[] = [
    "// Auto-generated by @tkwf/tsclient tkwf-contract emit",
    "// Do not edit manually. Regenerate from contract.ir.json (tkwf-contract emit).",
    `// contractHash: ${ir.contractHash}`,
    "",
    'import type { ChainablePromise, TkwfCallOptions, TkwfRestOperationMeta } from "@tkwf/tsclient";',
    "",
    "// ===== Query Operations =====",
    "export const Query = {",
  ];

  const queryPad = Math.max(...queryOps.map((o) => o.field.length), 0) + 2;
  for (const op of queryOps) lines.push(formatFieldEntry(op.field, "query", queryPad));
  lines.push("} as const;", "");

  lines.push("// ===== Mutation Operations =====");
  lines.push("export const Mutation = {");
  const mutationPad = Math.max(...mutationOps.map((o) => o.field.length), 0) + 2;
  for (const op of mutationOps) lines.push(formatFieldEntry(op.field, "mutation", mutationPad));
  lines.push("} as const;", "");

  // ===== Operation Selection Map =====
  const selectionOps = operations
    .filter((o) => typeof o.selection === "string" && o.selection.length > 0)
    .slice()
    .sort((a, b) => compareText(a.field, b.field));
  if (selectionOps.length > 0) {
    lines.push("// ===== Operation Selection Map =====");
    lines.push("// Auto-generated subfield selections for object-typed returns.");
    lines.push("// Used by Use()/Call() proxy to satisfy GraphQL subfield requirement.");
    lines.push("export const operationSelection = {");
    for (const op of selectionOps) {
      lines.push(`  ${op.field}: ${JSON.stringify(op.selection)},`);
    }
    lines.push("} as const;", "");
  }

  // ===== Operation Kind Map (G6) =====
  const sortedOps = operations.slice().sort((a, b) => compareText(a.field, b.field));
  lines.push("// ===== Operation Kind Map (G6) =====");
  lines.push('export const operationKinds: Readonly<Record<string, "query" | "mutation">> = {');
  for (const op of sortedOps) {
    lines.push(`  ${op.field}: "${op.kind}",`);
  }
  lines.push("} as const;", "");

  // ===== Operation Variable Types (G6) =====
  lines.push("// ===== Operation Variable Types (G6) =====");
  lines.push("export const operationVariableTypes: Record<string, Record<string, string>> = {");
  for (const op of sortedOps) {
    if (op.args.length === 0) {
      lines.push(`  ${op.field}: {},`);
      continue;
    }
    const entries = op.args.map((a) => `${a.name}: ${JSON.stringify(formatArgValue(a))}`).join(", ");
    lines.push(`  ${op.field}: { ${entries} },`);
  }
  lines.push("} as const;", "");

  // ===== REST Operations Metadata (v4.10.174 / ADR159) =====
  lines.push("// ===== REST Operations Metadata (v4.10.174 / ADR159) =====");
  lines.push("export const restOperations: Readonly<Record<string, TkwfRestOperationMeta>> = {");
  for (const op of sortedOps) {
    const rest = op.rest;
    if (!rest) continue;
    const entries: string[] = [
      `method: ${JSON.stringify(rest.method)}`,
      `route: ${JSON.stringify(rest.route)}`,
      `moduleKey: ${JSON.stringify(rest.moduleKey)}`,
      `moduleDefaultPrefix: ${JSON.stringify(rest.moduleDefaultPrefix)}`,
    ];
    if (rest.subDomain !== undefined) {
      entries.push(`subDomain: ${JSON.stringify(rest.subDomain)}`);
    }
    if (rest.subDomainRoutePrefix !== undefined) {
      entries.push(`subDomainRoutePrefix: ${JSON.stringify(rest.subDomainRoutePrefix)}`);
    }
    const bindings = rest.bindings
      .map(
        (b) =>
          `{ name: ${JSON.stringify(b.name)}, source: ${JSON.stringify(b.source)}, ` +
          `wireName: ${JSON.stringify(b.wireName)}, isBodyWrapper: ${b.isBodyWrapper ? "true" : "false"} }`,
      )
      .join(", ");
    entries.push(`bindings: [${bindings}]`);
    lines.push(`  ${op.field}: { ${entries.join(", ")} },`);
  }
  lines.push("};", "");

  // ===== Schema Types =====
  if (generatedInterfaces.length > 0) {
    lines.push("// ===== Schema Types (Auto-generated from schema.graphql) =====");
    for (const iface of generatedInterfaces) {
      lines.push("");
      lines.push(iface.body);
    }
    lines.push("");
  }

  // ===== Operation Argument Types =====
  if (argInterfaces.length > 0) {
    lines.push("// ===== Operation Argument Types =====");
    for (const argIface of argInterfaces) {
      lines.push("");
      lines.push(argIface.body);
    }
    lines.push("");
  }

  // ===== Service Typed Interfaces ===== (按 IR 权威 service 分组)
  const serviceMap = new Map<string, IrOperation[]>();
  for (const op of operations) {
    if (!serviceMap.has(op.service)) serviceMap.set(op.service, []);
    serviceMap.get(op.service)!.push(op);
  }
  const serviceNames = [...serviceMap.keys()].sort(compareText);

  // Consumer open business error codes (only emitted when declared in config.errorCodes).
  const topLevelSymbols = new Set<string>([
    "Query",
    "Mutation",
    "operationSelection",
    "operationKinds",
    "operationVariableTypes",
    "restOperations",
  ]);
  for (const iface of generatedInterfaces) topLevelSymbols.add(iface.typeName);
  for (const iface of argInterfaces) topLevelSymbols.add(iface.argTypeName);
  for (const serviceName of serviceNames) topLevelSymbols.add(`${serviceName}Service`);
  for (const entity of ir.queryableEntities) {
    topLevelSymbols.add(`${entity.name}Fields`);
    topLevelSymbols.add(`${entity.name}SelectFields`);
    topLevelSymbols.add(`${entity.name}OrderByFields`);
    topLevelSymbols.add(`${entity.name}QueryBuilder`);
  }
  const consumerErrorCodes = collectConsumerErrorCodes(ir, topLevelSymbols);

  lines.push("// ===== Service Typed Interfaces =====");
  for (const serviceName of serviceNames) {
    lines.push(`export interface ${serviceName}Service {`);
    for (const op of serviceMap.get(serviceName)!) {
      const argTypeName = op.args.length > 0 ? `${pascalCase(op.field)}Args` : null;
      const argsType = argTypeName && argTypeNameSet.has(argTypeName)
        ? argTypeName
        : "Record<string, unknown>";

      let retType = "unknown";
      if (interfaceNames.has(op.returnType)) {
        retType = op.returnType;
      } else if (scalarMap[op.returnType]) {
        retType = scalarMap[op.returnType];
      }
      const retTypeTs = op.returnIsList && retType !== "unknown"
        ? (op.returnListElemNonNull ? `${retType}[]` : `Array<${retType} | null>`)
        : retType;

      lines.push(`  ${op.field}(args?: ${argsType}, options?: TkwfCallOptions): ChainablePromise<${retTypeTs}>;`);
    }
    lines.push("}");
    lines.push("");
  }

  if (consumerErrorCodes.length > 0) {
    lines.push("// ===== Consumer Open Business Error Codes (config.errorCodes) =====");
    lines.push("export const ContractErrorCodes: Readonly<{");
    for (const entry of consumerErrorCodes) {
      lines.push(`  ${entry.name}: string;`);
    }
    lines.push("}> = {");
    for (const entry of consumerErrorCodes) {
      lines.push(`  ${entry.name}: ${JSON.stringify(entry.code)},`);
    }
    lines.push("};");
    lines.push("");
  }

  // ===== QueryBuilder Types =====
  const entities = (ir.queryableEntities as IrQueryableEntity[]).slice().sort((a, b) =>
    compareText(a.name, b.name),
  );
  if (entities.length > 0) {
    lines.push("// ===== QueryBuilder Types (V4.9.20) =====");
    lines.push('import { QueryBuilderBase, registerQueryBuilder } from "@tkwf/tsclient";');
    lines.push("import type {");
    lines.push("  StringFieldOperators, NumberFieldOperators, DecimalFieldOperators, EnumFieldOperators,");
    lines.push("  DateFieldOperators, BooleanFieldOperators,");
    lines.push("  OperationFilterInput, StringOperationFilterInput, BooleanOperationFilterInput,");
    lines.push("  EnumOperationFilterInput, Connection, Edge,");
    lines.push("  SelectFieldsOf, OrderByFieldsOf,");
    lines.push('} from "@tkwf/tsclient";');
    lines.push("");
    for (const entity of entities) {
      lines.push("");
      lines.push(renderEntityQueryBuilder(entity, scalarWires, enumNames));
    }
    lines.push("");
  }

  return lines.join("\n") + "\n";
}
