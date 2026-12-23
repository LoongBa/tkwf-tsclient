// v4.10.170 (ADR154): ArkTS contract emitter — shared contract.ir.json -> 9 contract/*.ets files.
// Consumes the shared IR only (no SDL parsing, no grouping/selection derivation; P2).
// Deterministic output: fixed sort keys, LF, no timestamps; generation-time fatal with evidence.
import type {
  ContractIR,
  ErrorCodesLike,
  IrArg,
  IrEnum,
  IrField,
  IrOperation,
  IrQueryableEntity,
  IrScalarWire,
  IrType,
} from "./extract.js";
import { DEFAULT_SCALAR_WIRES } from "./extract.js";

export const ARKTS_CODEGEN_GENERATOR = "tkwf_arkts_codegen";
export const ARKTS_CODEGEN_VERSION = "0.1.0";

/** Generation-time fatal (CLI catch -> stderr + exit 1). Message format documented in D07E/R2 plan. */
export class ArktsEmitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ArktsEmitError";
  }
}

export const ARKTS_CONTRACT_FILES = [
  "enums.ets",
  "models.ets",
  "inputs.ets",
  "operations.ets",
  "services.ets",
  "query_builders.ets",
  "api.ets",
  "manifest.ets",
  "Index.ets",
] as const;

// ── identifier / reserved lists (single source for emitter; SDK list mirrored by fixture test) ──

const ARKTS_RESERVED_WORDS = new Set([
  "break", "case", "catch", "class", "const", "continue", "debugger", "default", "delete",
  "do", "else", "enum", "export", "extends", "false", "finally", "for", "function", "if",
  "import", "in", "instanceof", "new", "null", "return", "super", "switch", "this", "throw",
  "true", "try", "typeof", "var", "void", "while", "with", "as", "implements", "interface",
  "let", "package", "private", "protected", "public", "static", "yield", "async", "await",
  "of", "get", "set", "type", "namespace", "module", "declare", "abstract", "is", "keyof",
  "readonly", "require", "number", "string", "boolean", "any", "unknown", "never", "object",
  "symbol", "bigint", "undefined",
]);

const ARKTS_GLOBAL_TYPE_NAMES = new Set([
  "Object", "Function", "Array", "String", "Number", "Boolean", "BigInt", "Symbol", "Promise",
  "Map", "Set", "Date", "RegExp", "JSON", "Math", "Error", "TypeError", "RangeError",
  "SyntaxError", "ReferenceError", "EvalError", "URIError", "AggregateError", "Record",
  "Partial", "Required", "Readonly", "Pick", "Omit", "Exclude", "Extract", "NonNullable",
  "Parameters", "ReturnType", "InstanceType",
]);

/**
 * Public exports of `tkwf_sdk/Index.ets`. Mirrored from the SDK barrel and verified by
 * `test-fixtures/arkts/tkwf-sdk-exports.json` in emit-arkts tests (R2 C-R2-2).
 */
export const TKWFSDK_EXPORTED_NAMES: ReadonlyArray<string> = [
  "AssetSessionStorage", "AuthCrypto", "BaseHttpTransport", "CHALLENGE_SELECTION",
  "DomainClientError", "DomainClientErrorOptions", "DomainClientUser", "EMPTY_ERROR_META",
  "ExternalSession", "GraphQLTransport", "HarmonyHttpClient", "InMemoryStorage",
  "LOGIN_SELECTION", "PING_SELECTION", "PreferencesStorage", "PreferencesStorageOptions",
  "PredicateInput", "PredicateNode", "RestTransport", "LeafNode", "CompoundNode", "GroupBuilder",
  "FieldOperators", "StringFieldOperators", "NumberFieldOperators", "DateFieldOperators",
  "DecimalFieldOperators", "LongFieldOperators", "BooleanFieldOperators", "EnumFieldOperators",
  "QueryBuilderBase", "REGISTER_SELECTION", "RpcEventData", "SelectFieldToken", "SortNode",
  "TKW_TIMEOUT_CANCEL_REASON", "TkwfAuthCredentials", "TkwfAuthState", "TkwfAuthStateKind",
  "TkwfAuthUninitialized", "TkwfAuthRestoring", "TkwfAuthUnauthenticated",
  "TkwfSessionKeyAuth", "TkwfExternalJwtAuth", "TkwfCallOptions", "TkwfCancelLink",
  "TkwfCancelToken", "TkwfChallengeResponse", "TkwfContext", "TkwfContextDelegate",
  "TkwfCryptoApi", "TkwfDecodeError", "TkwfErrorCodes", "TkwfEventBus", "TkwfHeaders",
  "TkwfHeartbeatConfig", "TkwfHost", "TkwfHostBridge", "TkwfHttpClient", "TkwfHttpRequest",
  "TkwfHttpResponse", "TkwfLoginAsOptions", "TkwfLoginContextOptions", "TkwfLoginPayload",
  "TkwfOperation", "TkwfOperationKind", "TkwfOptions", "TkwfPageInfoData", "TkwfPagedResponse",
  "TkwfParsedErrorMeta", "TkwfPingResult", "TkwfRawGraphQLTransport", "TkwfRegisterResult",
  "TkwfRequest", "TkwfRequestContext", "TkwfRestBinding", "TkwfRestOperationMeta", "TkwfRestPrefixDiagnosticsMode", "TkwfRestPrefixDrift", "TkwfRestRoutingManifest", "TkwfRestTransportOptions", "TkwfRequestInterceptor", "TkwfResponseContext",
  "TkwfResponseInterceptor", "TkwfRetryAfterInput", "TkwfRetryConfig", "TkwfServerErrorCodes",
  "TkwfService", "TkwfSession", "TkwfSessionFormatError", "TkwfSignContext", "TkwfSignHandler",
  "TkwfSortDirection", "TkwfStorage", "TkwfTenantIdProvider", "TkwfToErrorCodeInput",
  "TkwfTransport", "TkwfTransportOptions", "TkwfTransportType", "WireObject", "WireValue",
  "base64ToBytes", "bytesToHex", "calculateBackoffMs", "cancellationError", "createDomainErrorWithMeta",
  "decodeOperationField", "decodeWireList", "decodeWireObject", "decodeWireRecord",
  "delayWithCancel", "encodeAnyJson", "encodeDateTime", "encodeDecimal", "encodeLocalDate",
  "headerValue", "hexToBytes", "hmac", "inferGraphQLType", "invalidSortDirection",
  "isOperationRetryable", "isRequestRetryable", "isSameAuthState", "mapServerErrorCode",
  "normalizeClientError", "parseErrorMeta", "parseJsonText", "parseMetaForTest",
  "parseRetryAfterSeconds", "parseRpcEventEnvelope", "pbkdf2", "quoteGraphQLString",
  "diffRestRouting", "randomCodeVerifier", "randomSalt", "readAnyJson", "readArray", "readBigInt", "readBoolean",
  "readDateTime", "readDecimal", "readFloat", "readInt", "readLocalDate", "readNullableBigInt",
  "readNullableBoolean", "readNullableDateTime", "readNullableDecimal", "readNullableFloat",
  "readNullableInt", "readNullableLocalDate", "readNullableNumber", "readNullableString",
  "readNumber", "readString", "resolveVariableType", "stringifyJson", "toErrorCode",
  "tryParseJsonObject", "validateEndpoint",
];

const INFRA_NAMES = new Set(["TkwfOperations", "TkwfContractManifest"]);

const SKIP_TYPES = new Set(["Query", "Mutation", "Subscription"]);
const SKIP_METHODS = new Set(["toDto", "toEntity", "applyToEntity"]);
const OVERRIDE_TOKENS = new Set(["string", "number", "boolean", "bigint", "unknown"]);
function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

interface ErrCtx {
  domain: string;
  operation?: string;
  type?: string;
  field?: string;
}

function fail(ctx: ErrCtx, reason: string, evidence: string): never {
  const op = ctx.operation ?? "-";
  const type = ctx.type ?? "-";
  const field = ctx.field ?? "-";
  throw new ArktsEmitError(
    `[tkwf-arkts] domain=${ctx.domain || "-"} operation=${op} type=${type} field=${field}: ${reason} (evidence: ${evidence})`,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validGraphQLName(name: unknown): name is string {
  return typeof name === "string" && /^[_A-Za-z][_0-9A-Za-z]*$/.test(name);
}

function sanitizeIdent(name: string): string {
  let out = "";
  for (let i = 0; i < name.length; i++) {
    const ch = name.charAt(i);
    out += /[A-Za-z0-9_]/.test(ch) ? ch : "_";
  }
  if (out.length === 0) out = "x";
  if (/^[0-9]/.test(out)) out = "_" + out;
  if (out.startsWith("_")) out = "x" + out;
  return out;
}

function upperFirst(s: string): string {
  return s.length === 0 ? s : s.charAt(0).toUpperCase() + s.slice(1);
}

function lowerFirst(s: string): string {
  return s.length === 0 ? s : s.charAt(0).toLowerCase() + s.slice(1);
}

function toPascalCase(name: string): string {
  const parts = name.split(/[^A-Za-z0-9]+/).filter((p) => p.length > 0);
  return parts.map((p) => upperFirst(p)).join("");
}

function lowerCamelFromSnake(field: string): string {
  const parts = field.split("_").filter((p) => p.length > 0);
  if (parts.length === 0) return "";
  return lowerFirst(parts[0]) + parts.slice(1).map((p) => upperFirst(p)).join("");
}

function enumBaseMember(wire: string): string {
  const parts = wire.split("_").filter((p) => p.length > 0);
  if (parts.length === 0) return "";
  return parts.map((p) => upperFirst(p.toLowerCase())).join("");
}

function arkString(value: string): string {
  let out = "'";
  for (let i = 0; i < value.length; i++) {
    const ch = value.charAt(i);
    const code = value.charCodeAt(i);
    if (ch === "\\") out += "\\\\";
    else if (ch === "'") out += "\\'";
    else if (code === 10) out += "\\n";
    else if (code === 13) out += "\\r";
    else if (code === 9) out += "\\t";
    else if (code === 0x2028) out += "\\u2028";
    else if (code === 0x2029) out += "\\u2029";
    else out += ch;
  }
  return out + "'";
}

function assertSafeHeaderValue(label: string, value: string, ctx: ErrCtx): void {
  if (/[\r\n]/.test(value)) {
    fail(ctx, `IR ${label} 不能含换行（生成物头部注入风险）`, `${label}=${JSON.stringify(value)}`);
  }
}

// ── scalar table ──

type ScalarKind = "string" | "number" | "boolean" | "bigint" | "decimal" | "date" | "any";

interface ScalarInfo {
  kind: ScalarKind;
  typeText: string;
  read: string;
  readNullable: string;
  encoder: string | null;
}

function builtinScalar(gqlType: string): ScalarInfo | null {
  switch (gqlType) {
    case "String": case "ID": case "UUID": case "Url": case "URL":
      return { kind: "string", typeText: "string", read: "readString", readNullable: "readNullableString", encoder: null };
    case "Int": case "Byte": case "Short": case "UnsignedByte":
      return { kind: "number", typeText: "number", read: "readInt", readNullable: "readNullableInt", encoder: null };
    case "Float":
      return { kind: "number", typeText: "number", read: "readFloat", readNullable: "readNullableFloat", encoder: null };
    case "Boolean":
      return { kind: "boolean", typeText: "boolean", read: "readBoolean", readNullable: "readNullableBoolean", encoder: null };
    case "Long":
      return { kind: "bigint", typeText: "bigint", read: "readBigInt", readNullable: "readNullableBigInt", encoder: null };
    case "Decimal":
      return { kind: "decimal", typeText: "string", read: "readDecimal", readNullable: "readNullableDecimal", encoder: "encodeDecimal" };
    case "DateTime":
      return { kind: "date", typeText: "string", read: "readDateTime", readNullable: "readNullableDateTime", encoder: "encodeDateTime" };
    case "LocalDate":
      return { kind: "date", typeText: "string", read: "readLocalDate", readNullable: "readNullableLocalDate", encoder: "encodeLocalDate" };
    case "Any": case "JSON":
      return { kind: "any", typeText: "Object | null", read: "readAnyJson", readNullable: "readAnyJson", encoder: "encodeAnyJson" };
    default:
      return null;
  }
}

// ── file builder ──

interface FileBuilder {
  lines: string[];
  sdk: Set<string>;
  rel: Map<string, Set<string>>;
}

function newBuilder(): FileBuilder {
  return { lines: [], sdk: new Set(), rel: new Map() };
}

function sdkRef(b: FileBuilder, name: string): string {
  b.sdk.add(name);
  return name;
}

function relRef(b: FileBuilder, module: string, name: string): string {
  let set = b.rel.get(module);
  if (!set) {
    set = new Set();
    b.rel.set(module, set);
  }
  set.add(name);
  return name;
}

function headerLines(ir: ContractIR): string[] {
  return [
    `// GENERATED — DO NOT EDIT. generator=${ARKTS_CODEGEN_GENERATOR} v${ARKTS_CODEGEN_VERSION} schemaHash=${ir.schemaHash}`,
    `// contractHash=${ir.contractHash} domain=${ir.domain}`,
  ];
}

function finalizeBuilder(b: FileBuilder, ir: ContractIR, forceBlank = true): string {
  const lines: string[] = [...headerLines(ir)];
  const sdkNames = [...b.sdk].sort(cmp);
  const relModules = [...b.rel.keys()].sort(cmp);
  const importLines: string[] = [];
  if (sdkNames.length > 0) {
    importLines.push("import {");
    for (const name of sdkNames) importLines.push(`  ${name},`);
    importLines.push("} from 'tkwf_sdk';");
  }
  for (const mod of relModules) {
    const names = [...b.rel.get(mod)!].sort(cmp);
    importLines.push("import {");
    for (const name of names) importLines.push(`  ${name},`);
    importLines.push(`} from '${mod}';`);
  }
  if (importLines.length > 0) {
    lines.push("");
    lines.push(...importLines);
  }
  if (forceBlank || b.lines.length > 0) lines.push("");
  lines.push(...b.lines);
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines.join("\n") + "\n";
}

// ── resolved types ──

interface Resolved {
  kind: "scalar" | "enum" | "object" | "input";
  original: string;
  generated: string; // identifier for enum/object/input; typeText for scalar
  baseType: string;
  scalar: ScalarInfo | null;
}

function addNullable(text: string): string {
  const trimmed = text.trim();
  return /\|\s*null$/.test(trimmed) ? trimmed : `${trimmed} | null`;
}

function renderTypeText(
  resolved: Resolved,
  isList: boolean,
  isNonNull: boolean,
  listElemNonNull: boolean | undefined,
): string {
  let text: string;
  if (isList) {
    const elemBase = resolved.baseType;
    const elem = listElemNonNull === true ? elemBase : addNullable(elemBase);
    text = `Array<${elem}>`;
  } else {
    text = resolved.baseType;
  }
  return isNonNull ? text : addNullable(text);
}

// ── emit plan ──

interface ScalarOverride {
  token: string;
  info: ScalarInfo;
}

interface TypeSymbol {
  original: string;
  generated: string;
  kind: "object" | "input" | "enum";
  type?: IrType;
  enumType?: IrEnum;
  fields?: FieldPlan[];
  enumMembers?: Array<{ wire: string; member: string }>;
}

interface FieldPlan {
  wireName: string;
  generatedName: string;
  field: IrField;
}

interface ArgPlan {
  wireName: string;
  generatedName: string;
  arg: IrArg;
  variableType: string;
}

interface OperationPlan {
  op: IrOperation;
  constantName: string;
  methodName: string;
  argsInterfaceName: string | null;
  args: ArgPlan[];
}

interface ServicePlan {
  group: string;
  className: string;
  apiField: string;
  operations: OperationPlan[];
}

interface QueryFieldPlan {
  wireName: string;
  getterName: string;
  gqlType: string;
  family: string;
  operatorClass: string;
  enumName: string | null;
}

interface EntityPlan {
  entity: IrQueryableEntity;
  entityGenerated: string;
  fieldsClass: string;
  selectClass: string;
  builderClass: string;
  fields: QueryFieldPlan[];
}

interface Plan {
  ir: ContractIR;
  scalars: Map<string, ScalarOverride>;
  typesByName: Map<string, IrType>;
  enumsByName: Map<string, IrEnum>;
  symbols: Map<string, TypeSymbol>;
  modelTypes: TypeSymbol[];
  inputTypes: TypeSymbol[];
  enumTypes: TypeSymbol[];
  operations: OperationPlan[];
  services: ServicePlan[];
  entities: EntityPlan[];
  aggregateClassName: string;
  aliases: Map<string, string>;
}

const SERVICE_MEMBER_RESERVED = new Set([
  ...ARKTS_RESERVED_WORDS, "context", "callOperation", "callOperationWithEncoder", "toString", "constructor",
]);
const MODEL_MEMBER_RESERVED = new Set([
  ...ARKTS_RESERVED_WORDS, "wireNames", "fromJson", "toJson", "constructor", "toString",
]);
const INPUT_MEMBER_RESERVED = new Set([...ARKTS_RESERVED_WORDS, "constructor"]);
const API_MEMBER_RESERVED = new Set([...ARKTS_RESERVED_WORDS, "context", "fromHost", "constructor"]);
const ERROR_CODE_MEMBER_RESERVED = new Set([
  ...ARKTS_RESERVED_WORDS,
  "all", "serverCodeMap", "constructor", "prototype", "name", "length", "caller", "arguments",
  "toString", "valueOf", "apply", "bind", "call", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "toLocaleString",
]);

function uniqueMember(base: string, reserved: Set<string>, used: Set<string>, ownerName?: string): string {
  let candidate = sanitizeIdent(base);
  if (base !== candidate || reserved.has(candidate) || used.has(candidate) || (ownerName !== undefined && candidate === ownerName)) {
    if (base === candidate) candidate = candidate + "_";
    while (reserved.has(candidate) || used.has(candidate) || (ownerName !== undefined && candidate === ownerName)) {
      candidate = candidate + "_";
    }
  }
  return candidate;
}

function allocateFields(
  typeName: string,
  className: string,
  fields: IrField[],
  reserved: Set<string>,
  aliases: Map<string, string>,
  ctx: ErrCtx,
): FieldPlan[] {
  const kept = fields.filter((f) => !SKIP_METHODS.has(f.name));
  for (const f of kept) {
    if (!validGraphQLName(f.name)) fail(ctx, `非法字段名 "${String(f.name)}"`, `type=${typeName}; field=${String(f.name)}`);
    if (typeof f.gqlType !== "string" || !f.gqlType.trim()) {
      fail({ ...ctx, type: typeName, field: f.name }, "字段缺少 gqlType", `gqlType=${JSON.stringify(f.gqlType)}`);
    }
    if (typeof f.isList !== "boolean" || typeof f.isNonNull !== "boolean") {
      fail({ ...ctx, type: typeName, field: f.name }, "字段 isList/isNonNull 必须为 boolean", `isList=${JSON.stringify(f.isList)}; isNonNull=${JSON.stringify(f.isNonNull)}`);
    }
    if (f.nestedList === true) {
      fail({ ...ctx, type: typeName, field: f.name }, "嵌套列表（list depth > 1）不支持", `nestedList=true; gqlType=${String(f.gqlType)}`);
    }
    if (f.listElemNonNull !== undefined && typeof f.listElemNonNull !== "boolean") {
      fail({ ...ctx, type: typeName, field: f.name }, "listElemNonNull 必须为 boolean", `listElemNonNull=${JSON.stringify(f.listElemNonNull)}`);
    }
    if (f.listElemNonNull !== undefined && f.isList !== true) {
      fail({ ...ctx, type: typeName, field: f.name }, "listElemNonNull 出现在非列表字段（可空性模糊）", `isList=${String(f.isList)}; listElemNonNull=${JSON.stringify(f.listElemNonNull)}`);
    }
  }
  const used = new Set<string>();
  const result: FieldPlan[] = [];
  // First pass: keep natural names that need no escaping.
  const natural = new Map<IrField, string>();
  for (const f of kept) {
    const base = sanitizeIdent(f.name);
    if (base === f.name && !reserved.has(base) && base !== className && !used.has(base)) {
      used.add(base);
      natural.set(f, base);
    }
  }
  for (const f of kept) {
    let gen = natural.get(f);
    if (gen === undefined) {
      gen = uniqueMember(f.name, reserved, used, className);
      used.add(gen);
    }
    const plan: FieldPlan = { wireName: f.name, generatedName: gen, field: f };
    result.push(plan);
    if (gen !== f.name) {
      aliases.set(`field:${typeName}.${f.name}`, gen);
    }
  }
  return result;
}

function allocateArgs(
  op: IrOperation,
  reserved: Set<string>,
  aliases: Map<string, string>,
  ctx: ErrCtx,
): ArgPlan[] {
  const used = new Set<string>();
  const natural = new Map<IrArg, string>();
  for (const a of op.args) {
    if (!validGraphQLName(a.name)) fail({ ...ctx, operation: op.field }, `非法参数名 "${String(a.name)}"`, `arg=${String(a.name)}`);
    const base = sanitizeIdent(a.name);
    if (base === a.name && !reserved.has(base) && !used.has(base)) {
      used.add(base);
      natural.set(a, base);
    }
  }
  const out: ArgPlan[] = [];
  for (const a of op.args) {
    let gen = natural.get(a);
    if (gen === undefined) {
      gen = uniqueMember(a.name, reserved, used);
      used.add(gen);
    }
    const vtCandidate = op.variableTypes && typeof op.variableTypes[a.name] === "string"
      ? op.variableTypes[a.name]
      : a.variableType;
    if (typeof vtCandidate !== "string" || !vtCandidate.trim()) {
      fail({ ...ctx, operation: op.field, field: a.name }, "参数缺少 variableType", `arg=${a.name}; variableType=${JSON.stringify(vtCandidate)}`);
    }
    const plan: ArgPlan = { wireName: a.name, generatedName: gen, arg: a, variableType: vtCandidate };
    out.push(plan);
    if (gen !== a.name) {
      aliases.set(`arg:${op.field}.${a.name}`, gen);
    }
  }
  return out;
}

const SCALAR_WIRE_VALUES: ReadonlySet<string> = new Set([
  "string", "number", "bigint", "boolean", "decimal", "date-time", "date", "any",
]);

function resolveScalarWires(ir: ContractIR, ctx: ErrCtx): Record<string, IrScalarWire> {
  const raw = (ir as unknown as Record<string, unknown>).scalarWires;
  if (raw === undefined) return DEFAULT_SCALAR_WIRES;
  if (!isRecord(raw)) fail(ctx, "IR scalarWires 必须为对象", `scalarWires=${JSON.stringify(raw)}`);
  const record = raw as Record<string, unknown>;
  for (const key of Object.keys(DEFAULT_SCALAR_WIRES)) {
    if (!Object.prototype.hasOwnProperty.call(record, key)) {
      fail(ctx, `IR scalarWires 缺少已知标量 "${key}"`, `scalarWires keys=${Object.keys(record).sort(cmp).join("|") || "-"}`);
    }
  }
  for (const key of Object.keys(record)) {
    if (!Object.prototype.hasOwnProperty.call(DEFAULT_SCALAR_WIRES, key)) {
      fail(ctx, `IR scalarWires 含未知标量 "${key}"`, `scalarWires keys=${Object.keys(record).sort(cmp).join("|")}`);
    }
    const value = record[key];
    if (typeof value !== "string" || !SCALAR_WIRE_VALUES.has(value)) {
      fail(ctx, `IR scalarWires.${key} 非法`, `value=${JSON.stringify(value)}`);
    }
  }
  return record as Record<string, IrScalarWire>;
}

function defaultOperatorFamily(
  gqlType: string,
  enumNames: Set<string>,
  scalarWires: Record<string, IrScalarWire>,
): string | null {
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

function resolveScalar(
  gqlType: string,
  scalars: Map<string, ScalarOverride>,
  ctx: ErrCtx,
): ScalarInfo | null {
  const ov = scalars.get(gqlType);
  if (ov) {
    switch (ov.token) {
      case "string":
        return { kind: "string", typeText: "string", read: "readString", readNullable: "readNullableString", encoder: null };
      case "number":
        return { kind: "number", typeText: "number", read: "readNumber", readNullable: "readNullableNumber", encoder: null };
      case "boolean":
        return { kind: "boolean", typeText: "boolean", read: "readBoolean", readNullable: "readNullableBoolean", encoder: null };
      case "bigint":
        return { kind: "bigint", typeText: "bigint", read: "readBigInt", readNullable: "readNullableBigInt", encoder: null };
      case "unknown":
        return { kind: "any", typeText: "Object | null", read: "readAnyJson", readNullable: "readAnyJson", encoder: "encodeAnyJson" };
      default:
        fail(ctx, `不支持的 config.scalars token "${ov.token}"`, `scalar=${gqlType}; token=${JSON.stringify(ov.token)}`);
    }
  }
  return builtinScalar(gqlType);
}

function resolveRef(
  plan: Plan,
  gqlType: string,
  position: "output" | "input",
  ctx: ErrCtx,
): Resolved {
  if (typeof gqlType !== "string" || !gqlType.trim()) {
    fail(ctx, "缺少类型名", `gqlType=${JSON.stringify(gqlType)}`);
  }
  const scalarInfo = resolveScalar(gqlType, plan.scalars, ctx);
  if (scalarInfo) {
    return { kind: "scalar", original: gqlType, generated: scalarInfo.typeText, baseType: scalarInfo.typeText, scalar: scalarInfo };
  }
  const symEnum = plan.symbols.get(gqlType);
  if (symEnum && symEnum.kind === "enum") {
    return { kind: "enum", original: gqlType, generated: symEnum.generated, baseType: symEnum.generated, scalar: null };
  }
  const symType = plan.symbols.get(gqlType);
  if (symType && symType.kind === "object") {
    if (position === "input") {
      fail(ctx, `输入位置引用了对象类型 "${gqlType}"（GraphQL 非法/不支持）`, `gqlType=${gqlType}; position=input; kind=object`);
    }
    return { kind: "object", original: gqlType, generated: symType.generated, baseType: symType.generated, scalar: null };
  }
  if (symType && symType.kind === "input") {
    if (position === "output") {
      fail(ctx, `输出位置引用了输入类型 "${gqlType}"（GraphQL 非法/不支持）`, `gqlType=${gqlType}; position=output; kind=input`);
    }
    return { kind: "input", original: gqlType, generated: symType.generated, baseType: symType.generated, scalar: null };
  }
  if (SKIP_TYPES.has(gqlType)) {
    fail(ctx, `引用了根操作类型 "${gqlType}"（不支持作为字段/返回类型）`, `gqlType=${gqlType}`);
  }
  fail(ctx, `未知/无映射标量或类型 "${gqlType}"`, `gqlType=${gqlType}; scalars=${[...plan.scalars.keys()].sort(cmp).join("|") || "-"}`);
}

function buildPlan(ir: ContractIR): Plan {
  if (!isRecord(ir)) fail({ domain: "-" }, "IR 必须为对象", "ir=null-or-non-object");
  const rawDomain = (ir as unknown as Record<string, unknown>).domain;
  const domain = typeof rawDomain === "string" && rawDomain.trim().length > 0 ? rawDomain : "-";
  const rootCtx: ErrCtx = { domain };
  if (domain === "-") fail(rootCtx, "IR domain 必须是非空字符串", `domain=${JSON.stringify(rawDomain)}`);
  if ((ir as unknown as Record<string, unknown>).irSchemaVersion !== 1) {
    fail(rootCtx, "不支持的 IR（irSchemaVersion 必须为 1）", `irSchemaVersion=${JSON.stringify((ir as unknown as Record<string, unknown>).irSchemaVersion)}`);
  }
  if (typeof ir.schemaHash !== "string" || !ir.schemaHash.trim()) fail(rootCtx, "IR 缺少 schemaHash", "schemaHash=" + JSON.stringify(ir.schemaHash));
  if (typeof ir.contractHash !== "string" || !ir.contractHash.trim()) fail(rootCtx, "IR 缺少 contractHash", "contractHash=" + JSON.stringify(ir.contractHash));
  assertSafeHeaderValue("domain", ir.domain, rootCtx);
  assertSafeHeaderValue("schemaHash", ir.schemaHash, rootCtx);
  assertSafeHeaderValue("contractHash", ir.contractHash, rootCtx);
  if (!Array.isArray(ir.operations)) fail(rootCtx, "IR operations 缺失或不是数组", "operations=" + JSON.stringify(typeof ir.operations));
  if (!Array.isArray(ir.types)) fail(rootCtx, "IR types 缺失或不是数组", "types=" + JSON.stringify(typeof ir.types));
  if (!Array.isArray(ir.enums)) fail(rootCtx, "IR enums 缺失或不是数组", "enums=" + JSON.stringify(typeof ir.enums));
  if (!Array.isArray(ir.queryableEntities)) fail(rootCtx, "IR queryableEntities 缺失或不是数组", "queryableEntities=" + JSON.stringify(typeof ir.queryableEntities));
  if (!Array.isArray(ir.errorCodes)) fail(rootCtx, "IR errorCodes 缺失或不是数组", "errorCodes=" + JSON.stringify(typeof ir.errorCodes));

  // scalar overrides (F10)
  const scalarWires = resolveScalarWires(ir, rootCtx);
  const scalars = new Map<string, ScalarOverride>();
  if (ir.scalars !== undefined) {
    if (!isRecord(ir.scalars)) fail(rootCtx, "IR scalars 必须为对象", `scalars=${JSON.stringify(ir.scalars)}`);
    for (const [key, value] of Object.entries(ir.scalars as Record<string, unknown>)) {
      if (!validGraphQLName(key)) fail(rootCtx, `config.scalars 键 "${key}" 不是合法标量名`, `scalars key=${JSON.stringify(key)}`);
      if (typeof value !== "string" || !OVERRIDE_TOKENS.has(value)) {
        fail({ domain, type: key }, `不支持的 config.scalars token ${JSON.stringify(value)}（只允许 string/number/boolean/bigint/unknown）`, `scalars["${key}"]=${JSON.stringify(value)}`);
      }
      if (key === "Decimal" && scalarWires.Decimal === "decimal" && value !== "string") {
        fail(
          { domain, type: key },
          "config.scalars.Decimal 必须为 string（scalarWires.Decimal=decimal，Decimal 输出字符串线形态）",
          `scalars["Decimal"]=${JSON.stringify(value)}; scalarWires.Decimal=${scalarWires.Decimal}`,
        );
      }
      scalars.set(key, { token: value, info: builtinScalar("String")! });
    }
  }

  // unions (F3)
  if (ir.unions !== undefined) {
    if (!Array.isArray(ir.unions) || ir.unions.some((u) => typeof u !== "string" || !u.trim())) {
      fail(rootCtx, "IR unions 必须为非空字符串数组", `unions=${JSON.stringify(ir.unions)}`);
    }
    if (ir.unions.length > 0) {
      fail({ domain, type: ir.unions[0] }, "union 类型不支持", `unions=${ir.unions.join("|")}`);
    }
  }

  const typesByName = new Map<string, IrType>();
  const enumsByName = new Map<string, IrEnum>();
  const originalOwner = new Map<string, string>();
  for (const t of ir.types) {
    if (!isRecord(t)) fail(rootCtx, "IR type 条目必须为对象", `type=${JSON.stringify(t)}`);
    if (!validGraphQLName(t.name)) fail(rootCtx, `非法类型名 "${String(t.name)}"`, `name=${JSON.stringify(t.name)}`);
    const prev = originalOwner.get(t.name);
    if (prev) fail({ domain, type: t.name }, "同名类型冲突（type/enum 重复）", `name=${t.name}; sources=${prev},type`);
    originalOwner.set(t.name, "type");
    if (t.kind !== "object" && t.kind !== "input" && t.kind !== "interface") {
      fail({ domain, type: t.name }, `未知类型 kind "${String(t.kind)}"`, `kind=${JSON.stringify(t.kind)}`);
    }
    if (t.kind === "interface") {
      fail({ domain, type: t.name }, "interface 类型不支持（ArkTS 无结构类型/多态）", `kind=interface`);
    }
    if (t.implements !== undefined) {
      if (!Array.isArray(t.implements) || t.implements.some((x) => typeof x !== "string" || !x.trim())) {
        fail({ domain, type: t.name }, "implements 必须为非空字符串数组", `implements=${JSON.stringify(t.implements)}`);
      }
      if (t.implements.length > 0) {
        fail({ domain, type: t.name }, "interface 实现（implements）不支持", `implements=${t.implements.join("&")}`);
      }
    }
    if (t.oneOf === true) {
      fail({ domain, type: t.name }, "@OneOf 输入类型不支持", `oneOf=true; kind=${t.kind}`);
    }
    if (t.oneOf !== undefined && t.oneOf !== true && (t.oneOf as unknown) !== false) {
      fail({ domain, type: t.name }, "oneOf 字段非法", `oneOf=${JSON.stringify(t.oneOf)}`);
    }
    if (!Array.isArray(t.fields)) fail({ domain, type: t.name }, "类型 fields 缺失", `fields=${JSON.stringify(typeof t.fields)}`);
    typesByName.set(t.name, t);
  }
  for (const e of ir.enums) {
    if (!isRecord(e)) fail(rootCtx, "IR enum 条目必须为对象", `enum=${JSON.stringify(e)}`);
    if (!validGraphQLName(e.name)) fail(rootCtx, `非法枚举名 "${String(e.name)}"`, `name=${JSON.stringify(e.name)}`);
    const prev = originalOwner.get(e.name);
    if (prev) fail({ domain, type: e.name }, "同名类型/枚举冲突", `name=${e.name}; sources=${prev},enum`);
    originalOwner.set(e.name, "enum");
    if (!Array.isArray(e.values) || e.values.length === 0) {
      fail({ domain, type: e.name }, "枚举成员为空或非法", `values=${JSON.stringify(e.values)}`);
    }
    const seenWire = new Set<string>();
    for (const v of e.values) {
      if (typeof v !== "string" || v.length === 0) {
        fail({ domain, type: e.name }, "枚举成员 wire 值必须是非空字符串", `value=${JSON.stringify(v)}`);
      }
      if (seenWire.has(v)) fail({ domain, type: e.name }, `枚举成员 wire 值重复 "${v}"`, `value=${v}`);
      seenWire.add(v);
    }
    enumsByName.set(e.name, e);
  }
  for (const key of scalars.keys()) {
    if (typesByName.has(key) || enumsByName.has(key)) {
      fail({ domain, type: key }, "config.scalars 键与 IR 类型/枚举同名（会遮蔽类型，禁止）", `scalars key=${key}; existing=type/enum`);
    }
  }

  // operations structural validation
  const opFields = new Set<string>();
  for (const op of ir.operations) {
    if (!isRecord(op)) fail(rootCtx, "IR operation 条目必须为对象", `operation=${JSON.stringify(op)}`);
    if (!validGraphQLName(op.field)) fail(rootCtx, `非法操作名 "${String(op.field)}"`, `field=${JSON.stringify(op.field)}`);
    if (opFields.has(op.field)) fail({ domain, operation: op.field }, "重复操作名", `field=${op.field}`);
    opFields.add(op.field);
    if (op.kind !== "query" && op.kind !== "mutation") {
      fail({ domain, operation: op.field }, `操作 kind 非法 "${String(op.kind)}"`, `kind=${JSON.stringify(op.kind)}`);
    }
    if (typeof op.service !== "string" || !op.service.trim()) {
      fail({ domain, operation: op.field }, "操作缺少权威服务分组 service", `service=${JSON.stringify(op.service)}`);
    }
    if (op.nestedList === true) {
      fail({ domain, operation: op.field }, "返回嵌套列表（list depth > 1）不支持", `nestedList=true; returnType=${String(op.returnType)}`);
    }
    if (typeof op.returnType !== "string" || !op.returnType.trim()) {
      fail({ domain, operation: op.field }, "操作缺少 returnType", `returnType=${JSON.stringify(op.returnType)}`);
    }
    if (typeof op.returnIsList !== "boolean" || typeof op.returnIsNonNull !== "boolean") {
      fail({ domain, operation: op.field }, "returnIsList/returnIsNonNull 必须为 boolean", `returnIsList=${JSON.stringify(op.returnIsList)}; returnIsNonNull=${JSON.stringify(op.returnIsNonNull)}`);
    }
    if (op.returnListElemNonNull !== undefined && typeof op.returnListElemNonNull !== "boolean") {
      fail({ domain, operation: op.field }, "returnListElemNonNull 必须为 boolean", `returnListElemNonNull=${JSON.stringify(op.returnListElemNonNull)}`);
    }
    if (op.returnListElemNonNull !== undefined && op.returnIsList !== true) {
      fail({ domain, operation: op.field }, "returnListElemNonNull 出现在非列表返回（可空性模糊）", `returnIsList=${String(op.returnIsList)}; returnListElemNonNull=${JSON.stringify(op.returnListElemNonNull)}`);
    }
    if (!Array.isArray(op.args)) fail({ domain, operation: op.field }, "操作 args 缺失", `args=${JSON.stringify(typeof op.args)}`);
    if (op.variableTypes !== undefined && !isRecord(op.variableTypes)) {
      fail({ domain, operation: op.field }, "operation.variableTypes 必须为对象", `variableTypes=${JSON.stringify(op.variableTypes)}`);
    }
    const argNames = new Set<string>();
    for (const a of op.args) {
      if (!isRecord(a)) fail({ domain, operation: op.field }, "arg 条目必须为对象", `arg=${JSON.stringify(a)}`);
      if (!validGraphQLName(a.name)) fail({ domain, operation: op.field }, `非法参数名 "${String(a.name)}"`, `arg=${JSON.stringify(a.name)}`);
      if (argNames.has(a.name)) fail({ domain, operation: op.field, field: a.name }, "操作参数重复", `arg=${a.name}`);
      argNames.add(a.name);
      if (a.nestedList === true) {
        fail({ domain, operation: op.field, field: a.name }, "参数嵌套列表（list depth > 1）不支持", `nestedList=true; gqlType=${String(a.gqlType)}`);
      }
      if (typeof a.gqlType !== "string" || !a.gqlType.trim()) {
        fail({ domain, operation: op.field, field: a.name }, "参数缺少 gqlType", `gqlType=${JSON.stringify(a.gqlType)}`);
      }
      if (typeof a.isNonNull !== "boolean" || typeof a.isList !== "boolean") {
        fail({ domain, operation: op.field, field: a.name }, "arg isList/isNonNull 必须为 boolean", `isList=${JSON.stringify(a.isList)}; isNonNull=${JSON.stringify(a.isNonNull)}`);
      }
      if (a.listElemNonNull !== undefined && typeof a.listElemNonNull !== "boolean") {
        fail({ domain, operation: op.field, field: a.name }, "listElemNonNull 必须为 boolean", `listElemNonNull=${JSON.stringify(a.listElemNonNull)}`);
      }
      if (a.listElemNonNull !== undefined && a.isList !== true) {
        fail({ domain, operation: op.field, field: a.name }, "listElemNonNull 出现在非列表参数（可空性模糊）", `isList=${String(a.isList)}; listElemNonNull=${JSON.stringify(a.listElemNonNull)}`);
      }
    }
    if (op.variableTypes !== undefined) {
      for (const key of Object.keys(op.variableTypes)) {
        if (!argNames.has(key)) {
          fail({ domain, operation: op.field, field: key }, "variableTypes 含未声明参数", `key=${key}; args=${[...argNames].join("|")}`);
        }
        const vt = op.variableTypes[key];
        if (typeof vt !== "string" || !vt.trim()) {
          fail({ domain, operation: op.field, field: key }, "variableTypes 值为空", `key=${key}; value=${JSON.stringify(vt)}`);
        }
      }
      for (const name of argNames) {
        if (op.variableTypes[name] === undefined) {
          const arg = op.args.find((a) => a.name === name)!;
          if (typeof arg.variableType !== "string" || !arg.variableType.trim()) {
            fail({ domain, operation: op.field, field: name }, "variableTypes 与 args 不一致（缺 variableType）", `arg=${name}`);
          }
        }
      }
    }
  }

  // ── type/enum name allocation (two-pass) ──
  const modelRaw = ir.types.filter((t) => t.kind === "object" && !SKIP_TYPES.has(t.name));
  const inputRaw = ir.types.filter((t) => t.kind === "input");
  const enumRaw = [...ir.enums].sort((a, b) => cmp(a.name, b.name));
  const reservedTopLevel = new Set<string>([
    ...ARKTS_RESERVED_WORDS,
    ...ARKTS_GLOBAL_TYPE_NAMES,
    ...TKWFSDK_EXPORTED_NAMES,
    ...INFRA_NAMES,
  ]);
  const claimed = new Set<string>();
  const symbols = new Map<string, TypeSymbol>();
  const rawEntries: Array<{ original: string; kind: "object" | "input" | "enum"; type?: IrType; enumType?: IrEnum }> = [
    ...modelRaw.map((t) => ({ original: t.name, kind: "object" as const, type: t })),
    ...inputRaw.map((t) => ({ original: t.name, kind: "input" as const, type: t })),
    ...enumRaw.map((e) => ({ original: e.name, kind: "enum" as const, enumType: e })),
  ].sort((a, b) => cmp(a.original, b.original));
  const aliases = new Map<string, string>();
  // pass 1: keep natural valid names
  for (const entry of rawEntries) {
    const base = sanitizeIdent(entry.original);
    if (base === entry.original && !reservedTopLevel.has(base) && !claimed.has(base)) {
      claimed.add(base);
      symbols.set(entry.original, { original: entry.original, generated: base, kind: entry.kind, type: entry.type, enumType: entry.enumType });
    }
  }
  // pass 2: reserved / leading underscore / invalid names -> Model suffix + unique
  for (const entry of rawEntries) {
    if (symbols.has(entry.original)) continue;
    let cand = sanitizeIdent(entry.original) + "Model";
    while (reservedTopLevel.has(cand) || claimed.has(cand)) cand = cand + "_";
    claimed.add(cand);
    symbols.set(entry.original, { original: entry.original, generated: cand, kind: entry.kind, type: entry.type, enumType: entry.enumType });
    if (cand !== entry.original) aliases.set(`type:${entry.original}`, cand);
  }

  const plan: Plan = {
    ir,
    scalars,
    typesByName,
    enumsByName,
    symbols,
    modelTypes: [],
    inputTypes: [],
    enumTypes: [],
    operations: [],
    services: [],
    entities: [],
    aggregateClassName: "",
    aliases,
  };
  for (const entry of rawEntries) {
    const sym = symbols.get(entry.original)!;
    if (sym.kind === "object") plan.modelTypes.push(sym);
    else if (sym.kind === "input") plan.inputTypes.push(sym);
    else plan.enumTypes.push(sym);
  }
  plan.modelTypes.sort((a, b) => cmp(a.original, b.original));
  plan.inputTypes.sort((a, b) => cmp(a.original, b.original));
  plan.enumTypes.sort((a, b) => cmp(a.original, b.original));

  // enum members
  for (const sym of plan.enumTypes) {
    const e = sym.enumType!;
    const used = new Set<string>();
    const members: Array<{ wire: string; member: string }> = [];
    for (const wire of e.values) {
      let base = enumBaseMember(wire);
      if (!base) fail({ domain, type: e.name }, `枚举成员 "${wire}" 无法转为合法标识符`, `wire=${JSON.stringify(wire)}`);
      let cand = base;
      if (!validGraphQLName(cand)) cand = sanitizeIdent(cand);
      while (ARKTS_RESERVED_WORDS.has(cand) || used.has(cand)) cand = cand + "_";
      used.add(cand);
      members.push({ wire, member: cand });
      if (cand !== base) aliases.set(`enumMember:${e.name}.${wire}`, cand);
    }
    sym.enumMembers = members;
  }

  // model/input fields
  for (const sym of plan.modelTypes) {
    const t = sym.type!;
    sym.fields = allocateFields(
      t.name,
      sym.generated,
      t.fields,
      new Set([...MODEL_MEMBER_RESERVED, sym.generated]),
      aliases,
      { domain, type: t.name },
    );
  }
  for (const sym of plan.inputTypes) {
    const t = sym.type!;
    sym.fields = allocateFields(
      t.name,
      sym.generated,
      t.fields,
      new Set([...INPUT_MEMBER_RESERVED, sym.generated]),
      aliases,
      { domain, type: t.name },
    );
  }

  // claim helper top-level names
  const claimedBy = new Map<string, string>();
  for (const name of claimed) claimedBy.set(name, "schema-type/enum");
  const claimTopLevel = (preferred: string, context: string, ctx: ErrCtx): string => {
    if (!validGraphQLName(preferred)) {
      fail(ctx, `${context} 生成非法标识符 "${preferred}"`, `preferred=${JSON.stringify(preferred)}`);
    }
    if (reservedTopLevel.has(preferred) || claimed.has(preferred)) {
      fail(ctx, `${context} 顶层名冲突 "${preferred}"`, `name=${preferred}; existing=${claimedBy.get(preferred) ?? "reserved/sdk"}`);
    }
    claimed.add(preferred);
    claimedBy.set(preferred, context);
    return preferred;
  };

  // Aggregate root name
  const domainPascal = toPascalCase(ir.domain);
  if (!domainPascal || !/^[A-Za-z][A-Za-z0-9_]*$/.test(domainPascal)) {
    fail(rootCtx, `domain "${ir.domain}" 无法生成合法聚合根类名`, `domain=${JSON.stringify(ir.domain)}`);
  }
  plan.aggregateClassName = claimTopLevel(`${domainPascal}Api`, "Api 聚合根", rootCtx);

  // operations constants + service methods
  const sortedOps = [...ir.operations].sort((a, b) => cmp(a.field, b.field));
  const opConstants = new Map<string, string>();
  const usedConstants = new Set<string>();
  for (const op of sortedOps) {
    let cand = sanitizeIdent(op.field);
    if (ARKTS_RESERVED_WORDS.has(cand)) cand = cand + "_";
    while (usedConstants.has(cand)) cand = cand + "_";
    usedConstants.add(cand);
    opConstants.set(op.field, cand);
    if (cand !== op.field) aliases.set(`operationConstant:${op.field}`, cand);
  }
  const servicesByGroup = new Map<string, IrOperation[]>();
  for (const op of sortedOps) {
    const arr = servicesByGroup.get(op.service) ?? [];
    arr.push(op);
    servicesByGroup.set(op.service, arr);
  }
  const serviceGroups = [...servicesByGroup.keys()].sort(cmp);
  const serviceClassByGroup = new Map<string, string>();
  for (const group of serviceGroups) {
    const base = toPascalCase(group);
    if (!base || !/^[A-Za-z][A-Za-z0-9_]*$/.test(base)) {
      fail({ domain, operation: servicesByGroup.get(group)![0].field }, `服务分组 "${group}" 无法生成合法类名`, `service=${JSON.stringify(group)}`);
    }
    const className = claimTopLevel(`${base}Service`, `服务 "${group}" 类`, { domain, operation: servicesByGroup.get(group)![0].field });
    serviceClassByGroup.set(group, className);
  }
  // final method names first (escaped per service), then Args interface names derive from them
  const methodNamesByOp = new Map<string, string>();
  for (const group of serviceGroups) {
    const usedMethods = new Set<string>();
    for (const op of servicesByGroup.get(group)!) {
      let methodBase = lowerCamelFromSnake(op.field);
      if (!methodBase) fail({ domain, operation: op.field }, "操作名无法生成方法名", `field=${op.field}`);
      let method = methodBase;
      if (SERVICE_MEMBER_RESERVED.has(method)) method = method + "_";
      while (usedMethods.has(method)) method = method + "_";
      usedMethods.add(method);
      if (method !== op.field) aliases.set(`operationMethod:${op.field}`, method);
      methodNamesByOp.set(op.field, method);
    }
  }
  const argsInterfaceByOp = new Map<string, string>();
  for (const op of sortedOps) {
    if (op.args.length === 0) continue;
    const method = methodNamesByOp.get(op.field)!;
    const pref = `${upperFirst(method)}Args`;
    argsInterfaceByOp.set(op.field, claimTopLevel(pref, `操作 "${op.field}" Args 接口`, { domain, operation: op.field }));
  }
  for (const group of serviceGroups) {
    const className = serviceClassByGroup.get(group)!;
    const ops: OperationPlan[] = [];
    for (const op of servicesByGroup.get(group)!) {
      const method = methodNamesByOp.get(op.field)!;
      const argReserved = new Set([...INPUT_MEMBER_RESERVED]);
      const args = allocateArgs(op, argReserved, aliases, { domain, operation: op.field });
      ops.push({
        op,
        constantName: opConstants.get(op.field)!,
        methodName: method,
        argsInterfaceName: argsInterfaceByOp.get(op.field) ?? null,
        args,
      });
    }
    // API service field name (record alias later after unique allocation; reserve API member names later)
    let apiField = lowerFirst(toPascalCase(group));
    if (!apiField) apiField = lowerCamelFromSnake(group) || "service";
    plan.services.push({ group, className, apiField, operations: ops });
  }
  plan.operations = plan.services.flatMap((s) => s.operations).sort((a, b) => cmp(a.op.field, b.op.field));

  // input encoder functions
  for (const sym of plan.inputTypes) {
    sym.original = sym.original;
    claimTopLevel(`encode${sym.generated}`, `输入 "${sym.type!.name}" 编码函数`, { domain, type: sym.type!.name });
  }
  // enum helper functions
  const enumHelperNames = new Map<string, { fromWire: string; toWire: string }>();
  for (const sym of plan.enumTypes) {
    const base = lowerFirst(sym.generated);
    const fromWire = claimTopLevel(`${base}FromWire`, `枚举 "${sym.enumType!.name}" fromWire`, { domain, type: sym.enumType!.name });
    const toWire = claimTopLevel(`${base}ToWire`, `枚举 "${sym.enumType!.name}" toWire`, { domain, type: sym.enumType!.name });
    enumHelperNames.set(sym.original, { fromWire, toWire });
  }

  // queryable entities
  const sortedEntities = [...ir.queryableEntities].sort((a, b) => cmp(a.name, b.name));
  const entityNameSeen = new Set<string>();
  const entityPlanMap = new Map<string, EntityPlan>();
  for (const entity of sortedEntities) {
    if (!isRecord(entity) || !validGraphQLName(entity.name)) {
      fail(rootCtx, `非法可查询实体名 "${String(entity?.name)}"`, `entity=${JSON.stringify(entity?.name)}`);
    }
    const ectx: ErrCtx = { domain, type: entity.name };
    if (entityNameSeen.has(entity.name)) fail(ectx, "重复可查询实体", `entity=${entity.name}`);
    entityNameSeen.add(entity.name);
    const sym = symbols.get(entity.name);
    if (!sym || sym.kind !== "object") {
      fail(ectx, `可查询实体 "${entity.name}" 不是可生成的输出对象类型`, `entity=${entity.name}; kind=${sym?.kind ?? "missing"}`);
    }
    const className = sym.generated;
    if (typeof entity.resolverField !== "string" || !entity.resolverField.trim()) {
      fail(ectx, "可查询实体缺少 resolverField", `resolverField=${JSON.stringify(entity.resolverField)}`);
    }
    if (!validGraphQLName(entity.resolverField)) {
      fail(ectx, `resolverField "${entity.resolverField}" 非法`, `resolverField=${entity.resolverField}`);
    }
    if (!Array.isArray(entity.defaultFields) || entity.defaultFields.length === 0) {
      fail(ectx, "可查询实体 defaultFields 为空或非法", `defaultFields=${JSON.stringify(entity.defaultFields)}`);
    }
    if (!Array.isArray(entity.fields) || entity.fields.length === 0) {
      fail(ectx, "可查询实体 fields 为空或非法", `fields=${JSON.stringify(entity.fields)}`);
    }
    const modelFields = sym.fields ?? [];
    const modelWire = new Set(modelFields.map((f) => f.wireName));
    for (const df of entity.defaultFields) {
      if (typeof df !== "string" || !validGraphQLName(df)) {
        fail(ectx, `defaultFields 含非法字段 "${String(df)}"`, `defaultFields=${JSON.stringify(entity.defaultFields)}`);
      }
      if (SKIP_METHODS.has(df) || !modelWire.has(df)) {
        fail({ ...ectx, field: df }, `defaultFields 字段 "${df}" 不在模型字段中（或属于跳过集）`, `defaultFields=${entity.defaultFields.join("|")}; modelFields=${[...modelWire].join("|")}`);
      }
    }
    const fieldsClass = claimTopLevel(`${className}Fields`, `实体 "${entity.name}" Fields 类`, ectx);
    const selectClass = claimTopLevel(`${className}SelectFields`, `实体 "${entity.name}" SelectFields 类`, ectx);
    const builderClass = claimTopLevel(`${className}QueryBuilder`, `实体 "${entity.name}" QueryBuilder 类`, ectx);
    const usedGetters = new Set<string>();
    const qFields: QueryFieldPlan[] = [];
    for (const f of entity.fields) {
      if (!isRecord(f) || !validGraphQLName(f.name)) {
        fail(ectx, `可查询实体字段名非法 "${String(f?.name)}"`, `field=${JSON.stringify(f?.name)}`);
      }
      const fctx: ErrCtx = { domain, operation: entity.resolverField, type: entity.name, field: f.name };
      if (SKIP_METHODS.has(f.name) || !modelWire.has(f.name)) {
        fail(fctx, `可查询字段 "${f.name}" 不在模型字段中（或属于跳过集）`, `field=${f.name}; modelFields=${[...modelWire].join("|")}`);
      }
      if (typeof f.gqlType !== "string" || !f.gqlType.trim()) {
        fail(fctx, "可查询字段缺少 gqlType", `gqlType=${JSON.stringify(f.gqlType)}`);
      }
      const expectedFamily = defaultOperatorFamily(f.gqlType, new Set(enumsByName.keys()), scalarWires);
      if (!expectedFamily) {
        fail(fctx, `可查询字段类型 "${f.gqlType}" 无操作符族`, `gqlType=${f.gqlType}`);
      }
      if (f.operatorFamily !== expectedFamily) {
        fail(fctx, `operatorFamily 与 scalarWires/gqlType 不一致（extract 口径）`, `operatorFamily=${String(f.operatorFamily)}; expected=${expectedFamily}; gqlType=${f.gqlType}`);
      }
      // operator class by resolved type (scalars override first)
      let operatorClass: string;
      let enumName: string | null = null;
      const resolved = resolveRef(plan, f.gqlType, "output", fctx);
      if (resolved.kind === "enum") {
        operatorClass = "EnumFieldOperators";
        enumName = resolved.original;
      } else if (resolved.kind === "scalar" && resolved.scalar) {
        switch (resolved.scalar.kind) {
          case "string": operatorClass = "StringFieldOperators"; break;
          case "number": operatorClass = "NumberFieldOperators"; break;
          case "bigint": operatorClass = "LongFieldOperators"; break;
          case "decimal": operatorClass = "DecimalFieldOperators"; break;
          case "date": operatorClass = "DateFieldOperators"; break;
          case "boolean": operatorClass = "BooleanFieldOperators"; break;
          default:
            fail(fctx, `可查询字段解析类型无操作符类（${resolved.scalar.kind}）`, `gqlType=${f.gqlType}; kind=${resolved.scalar.kind}`);
        }
      } else {
        fail(fctx, `可查询字段解析为不可操作类型（${resolved.kind}）`, `gqlType=${f.gqlType}`);
      }
      let getter = f.name;
      if (INPUT_MEMBER_RESERVED.has(getter) || getter.startsWith("_") || !validGraphQLName(getter)) {
        getter = sanitizeIdent(getter);
      }
      if (INPUT_MEMBER_RESERVED.has(getter)) getter = getter + "_";
      while (usedGetters.has(getter)) getter = getter + "_";
      usedGetters.add(getter);
      if (getter !== f.name) aliases.set(`queryField:${entity.name}.${f.name}`, getter);
      qFields.push({ wireName: f.name, getterName: getter, gqlType: f.gqlType, family: f.operatorFamily, operatorClass, enumName });
    }
    const ep: EntityPlan = { entity, entityGenerated: className, fieldsClass, selectClass, builderClass, fields: qFields };
    entityPlanMap.set(entity.name, ep);
    plan.entities.push(ep);
  }

  // API member allocation (service fields + query factory methods)
  const apiUsed = new Set<string>(["context"]);
  for (const svc of plan.services) {
    let cand = svc.apiField;
    if (!validGraphQLName(cand)) cand = sanitizeIdent(cand);
    if (API_MEMBER_RESERVED.has(cand)) cand = cand + "_";
    while (apiUsed.has(cand)) cand = cand + "_";
    apiUsed.add(cand);
    const natural = lowerFirst(toPascalCase(svc.group));
    if (cand !== natural) aliases.set(`apiService:${svc.group}`, cand);
    svc.apiField = cand;
  }
  for (const ep of plan.entities) {
    const natural = `${lowerFirst(ep.entityGenerated)}Query`;
    let cand = natural;
    if (!validGraphQLName(cand)) cand = sanitizeIdent(cand);
    if (API_MEMBER_RESERVED.has(cand)) cand = cand + "_";
    while (apiUsed.has(cand)) cand = cand + "_";
    apiUsed.add(cand);
    if (cand !== natural) aliases.set(`apiQuery:${ep.entity.name}`, cand);
  }

  return plan;
}

// ── rendering helpers ──

function emitResolveRef(
  b: FileBuilder,
  plan: Plan,
  gqlType: string,
  position: "output" | "input",
  ctx: ErrCtx,
  imports: "none" | "models" | "inputs" | "enums" | "all",
): Resolved {
  const resolved = resolveRef(plan, gqlType, position, ctx);
  if (resolved.kind === "enum") {
    if (imports === "enums" || imports === "all") relRef(b, "./enums", resolved.generated);
  } else if (resolved.kind === "object") {
    if (imports === "models" || imports === "all") relRef(b, "./models", resolved.generated);
  } else if (resolved.kind === "input") {
    if (imports === "inputs" || imports === "all") relRef(b, "./inputs", resolved.generated);
  }
  return resolved;
}

function enumHelper(plan: Plan, enumOriginal: string): { fromWire: string; toWire: string } {
  const sym = plan.symbols.get(enumOriginal);
  if (!sym || sym.kind !== "enum") {
    fail({ domain: plan.ir.domain, type: enumOriginal }, "内部错误：枚举符号缺失", `enum=${enumOriginal}`);
  }
  const base = lowerFirst(sym.generated);
  return { fromWire: `${base}FromWire`, toWire: `${base}ToWire` };
}

function decodeElementExpr(
  b: FileBuilder,
  plan: Plan,
  resolved: Resolved,
  nullable: boolean,
  imports: "models" | "services" | "none",
): string {
  if (resolved.kind === "object") {
    const obj = imports === "services" ? relRef(b, "./models", resolved.generated) : resolved.generated;
    const inner = `${obj}.fromJson(${sdkRef(b, "decodeWireObject")}(item, itemPath), itemPath)`;
    return nullable ? `(item === null ? null : ${inner})` : inner;
  }
  if (resolved.kind === "enum") {
    const helper = enumHelper(plan, resolved.original);
    const fromWire = relRef(b, "./enums", helper.fromWire);
    if (nullable) return `(${sdkRef(b, "readNullableString")}(item, itemPath) === null ? null : ${fromWire}(${sdkRef(b, "readString")}(item, itemPath), itemPath))`;
    return `${fromWire}(${sdkRef(b, "readString")}(item, itemPath), itemPath)`;
  }
  const scalar = resolved.scalar!;
  if (scalar.kind === "any") return `${sdkRef(b, "readAnyJson")}(item, itemPath)`;
  return `${sdkRef(b, nullable ? scalar.readNullable : scalar.read)}(item, itemPath)`;
}

function encodeScalarExpr(
  b: FileBuilder,
  scalar: ScalarInfo,
  valueExpr: string,
  pathExpr: string,
): string {
  if (scalar.kind === "any") return `${sdkRef(b, "encodeAnyJson")}(${valueExpr}, ${pathExpr})`;
  if (scalar.kind === "decimal" || scalar.kind === "date") {
    return `${sdkRef(b, scalar.encoder!)}(${valueExpr}, ${pathExpr})`;
  }
  return valueExpr;
}

function scalarNeedsMapper(scalar: ScalarInfo): boolean {
  return scalar.kind === "decimal" || scalar.kind === "date" || scalar.kind === "any";
}

function buildPath(basePath: string, field: string, indexVar?: string): string {
  return indexVar === undefined
    ? `${basePath} + ${arkString("." + field)}`
    : `${basePath} + ${arkString("." + field + "[")} + ${indexVar}.toString() + ${arkString("]")}`;
}

function renderEnums(plan: Plan): string {
  const b = newBuilder();
  const blocks: string[] = [];
  for (const sym of plan.enumTypes) {
    const e = sym.enumType!;
    const members = sym.enumMembers!;
    const helper = enumHelper(plan, e.name);
    const lines: string[] = [];
    lines.push(`export enum ${sym.generated} {`);
    for (const m of members) {
      lines.push(`  ${m.member} = ${arkString(m.wire)},`);
    }
    lines.push("}");
    lines.push("");
    lines.push(`export function ${helper.fromWire}(`);
    lines.push("  value: string,");
    lines.push("  path: string,");
    lines.push(`): ${sym.generated} {`);
    lines.push("  switch (value) {");
    for (const m of members) {
      lines.push(`    case ${arkString(m.wire)}:`);
      lines.push(`      return ${sym.generated}.${m.member};`);
    }
    lines.push("    default:");
    sdkRef(b, "TkwfDecodeError");
    lines.push(`      throw new TkwfDecodeError(path, ${arkString(`Unknown ${sym.generated} wire value "`)} + value + '"');`);
    lines.push("  }");
    lines.push("}");
    lines.push("");
    lines.push(`export function ${helper.toWire}(value: ${sym.generated}): string {`);
    lines.push("  switch (value) {");
    for (const m of members) {
      lines.push(`    case ${sym.generated}.${m.member}:`);
      lines.push(`      return ${arkString(m.wire)};`);
    }
    lines.push("    default:");
    lines.push(`      throw new Error(${arkString(`Unsupported ${sym.generated} value: `)} + String(value));`);
    lines.push("  }");
    lines.push("}");
    blocks.push(lines.join("\n"));
  }
  b.lines = blocks.join("\n\n").split("\n");
  return finalizeBuilder(b, plan.ir);
}

function renderModels(plan: Plan): string {
  const b = newBuilder();
  const blocks: string[] = [];
  for (const sym of plan.modelTypes) {
    const type = sym.type!;
    const fields = sym.fields!;
    const lines: string[] = [];
    lines.push(`export class ${sym.generated} {`);
    for (const fp of fields) {
      const f = fp.field;
      const ctx: ErrCtx = { domain: plan.ir.domain, type: type.name, field: f.name };
      const resolved = emitResolveRef(b, plan, f.gqlType, "output", ctx, "enums");
      if (resolved.kind === "input") fail(ctx, "输出字段引用输入类型", `gqlType=${f.gqlType}`);
      const typeText = renderTypeText(resolved, f.isList, f.isNonNull, f.listElemNonNull);
      lines.push(`  readonly ${fp.generatedName}: ${typeText};`);
    }
    lines.push("");
    lines.push("  static readonly wireNames: Record<string, string> = {");
    for (const fp of fields) {
      lines.push(`    ${arkString(fp.generatedName)}: ${arkString(fp.wireName)},`);
    }
    lines.push("  };");
    lines.push("");
    if (fields.length === 0) {
      lines.push(`  constructor() {}`);
    } else {
      lines.push("  constructor(");
      for (const fp of fields) {
        const f = fp.field;
        const resolved = emitResolveRef(b, plan, f.gqlType, "output", { domain: plan.ir.domain, type: type.name, field: f.name }, "enums");
        const typeText = renderTypeText(resolved, f.isList, f.isNonNull, f.listElemNonNull);
        lines.push(`    ${fp.generatedName}: ${typeText},`);
      }
      lines.push("  ) {");
      for (const fp of fields) {
        lines.push(`    this.${fp.generatedName} = ${fp.generatedName};`);
      }
      lines.push("  }");
    }
    lines.push("");
    // fromJson
    lines.push(`  static fromJson(record: WireObject, path: string): ${sym.generated} {`);
    sdkRef(b, "WireObject");
    const locals: string[] = [];
    const ctorArgs: string[] = [];
    for (const fp of fields) {
      const f = fp.field;
      const ctx: ErrCtx = { domain: plan.ir.domain, type: type.name, field: f.name };
      const resolved = resolveRef(plan, f.gqlType, "output", ctx);
      const pathExpr = buildPath("path", f.name);
      const rawExpr = `record[${arkString(f.name)}]`;
      // For nullable object/list/enum we can use ternary; all types support ternary expression on raw.
      let valueExpr: string;
      if (f.isList) {
        const elemNullable = f.listElemNonNull !== true;
        const elemTypeText = elemNullable ? addNullable(resolved.baseType) : resolved.baseType;
        const decodeEl = decodeElementExpr(b, plan, resolved, elemNullable, "none");
        const listExpr = `${sdkRef(b, "readArray")}<${elemTypeText}>(${rawExpr}, ${pathExpr}, (item: Object | null, itemPath: string): ${elemTypeText} => ${decodeEl})`;
        valueExpr = f.isNonNull ? listExpr : `(${rawExpr} === null || ${rawExpr} === undefined ? null : ${listExpr})`;
      } else if (resolved.kind === "object") {
        const inner = `${resolved.generated}.fromJson(${sdkRef(b, "decodeWireObject")}(${rawExpr}, ${pathExpr}), ${pathExpr})`;
        valueExpr = f.isNonNull ? inner : `(${rawExpr} === null || ${rawExpr} === undefined ? null : ${inner})`;
      } else if (resolved.kind === "enum") {
        const helper = enumHelper(plan, resolved.original);
        const fromWire = relRef(b, "./enums", helper.fromWire);
        if (f.isNonNull) {
          valueExpr = `${fromWire}(${sdkRef(b, "readString")}(${rawExpr}, ${pathExpr}), ${pathExpr})`;
        } else {
          const rawStr = `rawStr_${fp.generatedName}`;
          locals.push(`    const ${rawStr} = ${sdkRef(b, "readNullableString")}(${rawExpr}, ${pathExpr});`);
          valueExpr = `(${rawStr} === null ? null : ${fromWire}(${rawStr}, ${pathExpr}))`;
        }
      } else {
        const scalar = resolved.scalar!;
        if (scalar.kind === "any") {
          valueExpr = `${sdkRef(b, "readAnyJson")}(${rawExpr}, ${pathExpr})`;
        } else {
          valueExpr = `${sdkRef(b, f.isNonNull ? scalar.read : scalar.readNullable)}(${rawExpr}, ${pathExpr})`;
        }
      }
      ctorArgs.push(valueExpr);
    }
    for (const l of locals) lines.push(l);
    if (fields.length === 0) {
      lines.push(`    return new ${sym.generated}();`);
    } else {
      lines.push(`    return new ${sym.generated}(`);
      for (const a of ctorArgs) lines.push(`      ${a},`);
      lines.push("    );");
    }
    lines.push("  }");
    lines.push("");
    // toJson
    lines.push(`  toJson(): WireObject {`);
    sdkRef(b, "WireObject");
    const requiredFields = fields.filter((fp) => fp.field.isNonNull);
    const optionalFields = fields.filter((fp) => !fp.field.isNonNull);
    const prelude: string[] = [];
    const encodeFieldValue = (fp: FieldPlan, indent: string): { lines: string[]; expr: string } => {
      const f = fp.field;
      const ctx: ErrCtx = { domain: plan.ir.domain, type: type.name, field: f.name };
      const resolved = resolveRef(plan, f.gqlType, "output", ctx);
      const pathExpr = arkString(`${type.name}.${f.name}`);
      const valueRef = `this.${fp.generatedName}`;
      if (!f.isList) {
        if (resolved.kind === "object") return { lines: [], expr: `${valueRef}.toJson()` };
        if (resolved.kind === "enum") {
          const helper = enumHelper(plan, resolved.original);
          const toWire = relRef(b, "./enums", helper.toWire);
          return { lines: [], expr: `${toWire}(${valueRef})` };
        }
        return { lines: [], expr: encodeScalarExpr(b, resolved.scalar!, valueRef, pathExpr) };
      }
      // list
      let needsMap = true;
      if (resolved.kind === "scalar") needsMap = scalarNeedsMapper(resolved.scalar!);
      if (!needsMap) return { lines: [], expr: valueRef };
      const varName = `wire_${fp.generatedName}`;
      const ls: string[] = [];
      ls.push(`${indent}const ${varName}: Array<Object | null> = [];`);
      ls.push(`${indent}for (const item of ${valueRef}) {`);
      const elemNullable = f.listElemNonNull !== true;
      let itemExpr: string;
      if (elemNullable) {
        if (resolved.kind === "object") {
          itemExpr = `item === null ? null : item.toJson()`;
        } else if (resolved.kind === "enum") {
          const helper = enumHelper(plan, resolved.original);
          const toWire = relRef(b, "./enums", helper.toWire);
          itemExpr = `item === null ? null : ${toWire}(item)`;
        } else {
          itemExpr = `item === null ? null : ${encodeScalarExpr(b, resolved.scalar!, "item", `${pathExpr} + ${arkString("[]")}`)}`;
        }
        ls.push(`${indent}  ${varName}.push(${itemExpr});`);
      } else {
        if (resolved.kind === "object") {
          ls.push(`${indent}  ${varName}.push(item.toJson());`);
        } else if (resolved.kind === "enum") {
          const helper = enumHelper(plan, resolved.original);
          const toWire = relRef(b, "./enums", helper.toWire);
          ls.push(`${indent}  ${varName}.push(${toWire}(item));`);
        } else {
          ls.push(`${indent}  ${varName}.push(${encodeScalarExpr(b, resolved.scalar!, "item", `${pathExpr} + ${arkString("[]")}`)});`);
        }
      }
      ls.push(`${indent}}`);
      return { lines: ls, expr: varName };
    };
    if (requiredFields.length === 0 && optionalFields.length === 0) {
      lines.push("    return {};");
    } else {
      const requiredExprs: string[] = [];
      for (const fp of requiredFields) {
        const enc = encodeFieldValue(fp, "    ");
        prelude.push(...enc.lines);
        requiredExprs.push(`      ${arkString(fp.wireName)}: ${enc.expr},`);
      }
      lines.push(...prelude);
      lines.push("    const out: WireObject = {");
      lines.push(...requiredExprs);
      lines.push("    };");
      for (const fp of optionalFields) {
        const enc = encodeFieldValue(fp, "      ");
        lines.push(`    if (this.${fp.generatedName} !== null) {`);
        lines.push(...enc.lines);
        lines.push(`      out[${arkString(fp.wireName)}] = ${enc.expr};`);
        lines.push("    }");
      }
      lines.push("    return out;");
    }
    lines.push("  }");
    lines.push("}");
    blocks.push(lines.join("\n"));
  }
  b.lines = blocks.join("\n\n").split("\n");
  return finalizeBuilder(b, plan.ir);
}

function encodeInputField(
  b: FileBuilder,
  plan: Plan,
  fp: FieldPlan,
  ownerType: string,
  outName: string,
  pathBase: string,
  indent: string,
): string[] {
  const f = fp.field;
  const ctx: ErrCtx = { domain: plan.ir.domain, type: ownerType, field: f.name };
  const resolved = resolveRef(plan, f.gqlType, "input", ctx);
  const valueRef = `value.${fp.generatedName}`;
  const pathExpr = buildPath(pathBase, f.name);
  const lines: string[] = [];
  const emitEncodeExpr = (expr: string, pExpr: string, varName?: string): { lines: string[]; expr: string } => {
    if (!f.isList) {
      if (resolved.kind === "object") fail(ctx, "输入字段引用对象类型", `gqlType=${f.gqlType}`);
      if (resolved.kind === "enum") {
        const helper = enumHelper(plan, resolved.original);
        const toWire = relRef(b, "./enums", helper.toWire);
        return { lines: [], expr: `${toWire}(${expr})` };
      }
      if (resolved.kind === "input") {
        const fn = `encode${resolved.generated}`;
        return { lines: [], expr: `${fn}(${expr}, ${pExpr})` };
      }
      return { lines: [], expr: encodeScalarExpr(b, resolved.scalar!, expr, pExpr) };
    }
    // list
    let needsMap = true;
    if (resolved.kind === "scalar") needsMap = scalarNeedsMapper(resolved.scalar!);
    if (!needsMap) return { lines: [], expr };
    const vName = varName ?? `wire_${fp.generatedName}`;
    const ls: string[] = [];
    const idx = "i";
    ls.push(`${indent}const ${vName}: Array<Object | null> = [];`);
    ls.push(`${indent}for (let ${idx} = 0; ${idx} < ${expr}.length; ${idx}++) {`);
    ls.push(`${indent}  const item = ${expr}[${idx}];`);
    const itemP = `${pExpr} + ${arkString("[")} + ${idx}.toString() + ${arkString("]")}`;
    const elemNullable = f.listElemNonNull !== true;
    if (elemNullable) {
      let encoded: string;
      if (resolved.kind === "input") {
        const fn = `encode${resolved.generated}`;
        encoded = `${fn}(item, ${itemP})`;
      } else if (resolved.kind === "enum") {
        const helper = enumHelper(plan, resolved.original);
        const toWire = relRef(b, "./enums", helper.toWire);
        encoded = `${toWire}(item)`;
      } else {
        encoded = encodeScalarExpr(b, resolved.scalar!, "item", itemP);
      }
      ls.push(`${indent}  if (item === null || item === undefined) {`);
      ls.push(`${indent}    ${vName}.push(null);`);
      ls.push(`${indent}  } else {`);
      ls.push(`${indent}    ${vName}.push(${encoded});`);
      ls.push(`${indent}  }`);
    } else {
      let encoded: string;
      if (resolved.kind === "input") {
        const fn = `encode${resolved.generated}`;
        encoded = `${fn}(item, ${itemP})`;
      } else if (resolved.kind === "enum") {
        const helper = enumHelper(plan, resolved.original);
        const toWire = relRef(b, "./enums", helper.toWire);
        encoded = `${toWire}(item)`;
      } else {
        encoded = encodeScalarExpr(b, resolved.scalar!, "item", itemP);
      }
      ls.push(`${indent}  ${vName}.push(${encoded});`);
    }
    ls.push(`${indent}}`);
    return { lines: ls, expr: vName };
  };
  if (f.isNonNull) {
    const enc = emitEncodeExpr(valueRef, pathExpr);
    lines.push(...enc.lines);
    lines.push(`${indent}${outName}[${arkString(f.name)}] = ${enc.expr};`);
  } else {
    lines.push(`${indent}if (${valueRef} !== undefined) {`);
    lines.push(`${indent}  if (${valueRef} === null) {`);
    lines.push(`${indent}    ${outName}[${arkString(f.name)}] = null;`);
    lines.push(`${indent}  } else {`);
    const enc = emitEncodeExpr(valueRef, pathExpr);
    for (const l of enc.lines) lines.push(`${indent}  ${l}`);
    lines.push(`${indent}    ${outName}[${arkString(f.name)}] = ${enc.expr};`);
    lines.push(`${indent}  }`);
    lines.push(`${indent}}`);
  }
  return lines;
}

function renderInputs(plan: Plan): string {
  const b = newBuilder();
  const blocks: string[] = [];
  for (const sym of plan.inputTypes) {
    const type = sym.type!;
    const fields = sym.fields!;
    const lines: string[] = [];
    lines.push(`export interface ${sym.generated} {`);
    for (const fp of fields) {
      const f = fp.field;
      const ctx: ErrCtx = { domain: plan.ir.domain, type: type.name, field: f.name };
      const resolved = emitResolveRef(b, plan, f.gqlType, "input", ctx, "enums");
      if (resolved.kind === "object") fail(ctx, "输入字段引用对象类型", `gqlType=${f.gqlType}`);
      const typeText = renderTypeText(resolved, f.isList, f.isNonNull, f.listElemNonNull);
      if (f.isNonNull) lines.push(`  ${fp.generatedName}: ${typeText};`);
      else lines.push(`  ${fp.generatedName}?: ${typeText};`);
    }
    lines.push("}");
    lines.push("");
    sdkRef(b, "WireObject");
    lines.push(`export function encode${sym.generated}(value: ${sym.generated}, path: string): WireObject {`);
    lines.push("  const out: WireObject = {};");
    for (const fp of fields) {
      lines.push(...encodeInputField(b, plan, fp, type.name, "out", "path", "  "));
    }
    lines.push("  return out;");
    lines.push("}");
    blocks.push(lines.join("\n"));
  }
  b.lines = blocks.join("\n\n").split("\n");
  return finalizeBuilder(b, plan.ir);
}

function renderOperations(plan: Plan): string {
  const b = newBuilder();
  const lines: string[] = [];
  lines.push("/** Compile-time operation metadata (field / kind / selection / variableTypes). */");
  lines.push("export class TkwfOperations {");
  for (const opPlan of plan.operations) {
    const op = opPlan.op;
    const sel = typeof op.selection === "string" && op.selection.trim().length > 0 ? op.selection.trim() : null;
    lines.push("");
    lines.push(`  static readonly ${opPlan.constantName}: TkwfOperation = new TkwfOperation(`);
    lines.push(`    ${arkString(op.field)},`);
    sdkRef(b, "TkwfOperationKind");
    lines.push(`    TkwfOperationKind.${op.kind === "mutation" ? "Mutation" : "Query"},`);
    lines.push(`    ${sel === null ? "null" : arkString(sel)},`);
    lines.push("    {");
    for (const ap of opPlan.args) {
      lines.push(`      ${arkString(ap.wireName)}: ${arkString(ap.variableType)},`);
    }
    lines.push("    },");
    lines.push("  );");
  }
  lines.push("}");
  sdkRef(b, "TkwfOperation");
  b.lines = lines;
  return finalizeBuilder(b, plan.ir);
}

function renderDecodeReturnLambda(
  b: FileBuilder,
  plan: Plan,
  opPlan: OperationPlan,
): string {
  const op = opPlan.op;
  const ctx: ErrCtx = { domain: plan.ir.domain, operation: op.field };
  const resolved = emitResolveRef(b, plan, op.returnType, "output", ctx, "all");
  if (resolved.kind === "input") fail(ctx, "操作返回输入类型", `returnType=${op.returnType}`);
  const rootPath = arkString(op.field);
  const retTypeText = renderTypeText(resolved, op.returnIsList, op.returnIsNonNull, op.returnListElemNonNull);
  const dataVar = "data";
  const dataPath = rootPath;
  let expr: string;
  if (op.returnIsList) {
    const elemNullable = op.returnListElemNonNull !== true;
    const elemType = elemNullable ? addNullable(resolved.baseType) : resolved.baseType;
    const decodeEl = decodeElementExpr(b, plan, resolved, elemNullable, "services");
    const listExpr = `${sdkRef(b, "readArray")}<${elemType}>(${dataVar}, ${dataPath}, (item: Object | null, itemPath: string): ${elemType} => ${decodeEl})`;
    expr = op.returnIsNonNull ? listExpr : `(${dataVar} === null ? null : ${listExpr})`;
  } else if (resolved.kind === "object") {
    const inner = `${resolved.generated}.fromJson(${sdkRef(b, "decodeWireObject")}(${dataVar}, ${dataPath}), ${dataPath})`;
    expr = op.returnIsNonNull ? inner : `(${dataVar} === null ? null : ${inner})`;
  } else if (resolved.kind === "enum") {
    const helper = enumHelper(plan, resolved.original);
    const fromWire = relRef(b, "./enums", helper.fromWire);
    if (op.returnIsNonNull) {
      expr = `${fromWire}(${sdkRef(b, "readString")}(${dataVar}, ${dataPath}), ${dataPath})`;
    } else {
      expr = `(${sdkRef(b, "readNullableString")}(${dataVar}, ${dataPath}) === null ? null : ${fromWire}(${sdkRef(b, "readString")}(${dataVar}, ${dataPath}), ${dataPath}))`;
    }
  } else {
    const scalar = resolved.scalar!;
    if (scalar.kind === "any") expr = `${sdkRef(b, "readAnyJson")}(${dataVar}, ${dataPath})`;
    else expr = `${sdkRef(b, op.returnIsNonNull ? scalar.read : scalar.readNullable)}(${dataVar}, ${dataPath})`;
  }
  return `(data: Object | null): ${retTypeText} => ${expr}`;
}

function renderServices(plan: Plan): string {
  const b = newBuilder();
  const blocks: string[] = [];
  // Args interfaces
  for (const opPlan of plan.operations) {
    if (!opPlan.argsInterfaceName) continue;
    const op = opPlan.op;
    const lines: string[] = [];
    lines.push(`export interface ${opPlan.argsInterfaceName} {`);
    for (const ap of opPlan.args) {
      const ctx: ErrCtx = { domain: plan.ir.domain, operation: op.field, field: ap.wireName };
      const resolved = emitResolveRef(b, plan, ap.arg.gqlType, "input", ctx, "all");
      if (resolved.kind === "object") fail(ctx, "参数引用对象类型", `gqlType=${ap.arg.gqlType}`);
      const typeText = renderTypeText(resolved, ap.arg.isList, ap.arg.isNonNull, ap.arg.listElemNonNull);
      if (ap.arg.isNonNull) lines.push(`  ${ap.generatedName}: ${typeText};`);
      else lines.push(`  ${ap.generatedName}?: ${typeText};`);
    }
    lines.push("}");
    blocks.push(lines.join("\n"));
  }
  // Services
  const services = [...plan.services].sort((a, b2) => cmp(a.className, b2.className));
  for (const svc of services) {
    const lines: string[] = [];
    lines.push(`export class ${svc.className} extends TkwfService {`);
    sdkRef(b, "TkwfService");
    sdkRef(b, "TkwfContext");
    lines.push("  constructor(context: TkwfContext) {");
    lines.push("    super(context);");
    lines.push("  }");
    for (const opPlan of svc.operations) {
      const op = opPlan.op;
      const ctx: ErrCtx = { domain: plan.ir.domain, operation: op.field };
      const resolved = emitResolveRef(b, plan, op.returnType, "output", ctx, "all");
      if (resolved.kind === "input") fail(ctx, "操作返回输入类型", `returnType=${op.returnType}`);
      const retTypeText = renderTypeText(resolved, op.returnIsList, op.returnIsNonNull, op.returnListElemNonNull);
      lines.push("");
      sdkRef(b, "TkwfCallOptions");
      relRef(b, "./operations", "TkwfOperations");
      if (opPlan.argsInterfaceName) {
        lines.push(`  ${opPlan.methodName}(`);
        lines.push(`    args: ${opPlan.argsInterfaceName},`);
        lines.push("    options: TkwfCallOptions | null = null,");
        lines.push(`  ): Promise<${retTypeText}> {`);
      } else {
        lines.push(`  ${opPlan.methodName}(options: TkwfCallOptions | null = null): Promise<${retTypeText}> {`);
      }
      const decode = renderDecodeReturnLambda(b, plan, opPlan);
      if (opPlan.args.length === 0) {
        lines.push(`    return this.callOperation<${retTypeText}>(`);
        lines.push(`      TkwfOperations.${opPlan.constantName},`);
        lines.push("      null,");
        lines.push(`      ${decode},`);
        lines.push("      options,");
        lines.push("    );");
      } else {
        sdkRef(b, "WireObject");
        lines.push(`    return this.callOperationWithEncoder<${retTypeText}>(`);
        lines.push(`      TkwfOperations.${opPlan.constantName},`);
        lines.push("      (): WireObject => {");
        lines.push("        const variables: WireObject = {};");
        for (const ap of opPlan.args) {
          const argCtx: ErrCtx = { domain: plan.ir.domain, operation: op.field, field: ap.wireName };
          const argResolved = resolveRef(plan, ap.arg.gqlType, "input", argCtx);
          if (argResolved.kind === "object") fail(argCtx, "参数引用对象类型", `gqlType=${ap.arg.gqlType}`);
          const valueRef = `args.${ap.generatedName}`;
          const pathExpr = buildPath(arkString(op.field), ap.wireName);
          const encodeArgValue = (expr: string, pExpr: string, vName: string, indent: string): { lines: string[]; expr: string } => {
            if (!ap.arg.isList) {
              if (argResolved.kind === "enum") {
                const helper = enumHelper(plan, argResolved.original);
                const toWire = relRef(b, "./enums", helper.toWire);
                return { lines: [], expr: `${toWire}(${expr})` };
              }
              if (argResolved.kind === "input") {
                const fn = `encode${argResolved.generated}`;
                relRef(b, "./inputs", fn);
                return { lines: [], expr: `${fn}(${expr}, ${pExpr})` };
              }
              return { lines: [], expr: encodeScalarExpr(b, argResolved.scalar!, expr, pExpr) };
            }
            let needsMap = true;
            if (argResolved.kind === "scalar") needsMap = scalarNeedsMapper(argResolved.scalar!);
            if (!needsMap) return { lines: [], expr };
            const ls: string[] = [];
            ls.push(`${indent}const ${vName}: Array<Object | null> = [];`);
            ls.push(`${indent}for (let i = 0; i < ${expr}.length; i++) {`);
            ls.push(`${indent}  const item = ${expr}[i];`);
            const itemP = `${pExpr} + ${arkString("[")} + i.toString() + ${arkString("]")}`;
            const elemNullable = ap.arg.listElemNonNull !== true;
            let encoded: string;
            if (argResolved.kind === "input") {
              const fn = `encode${argResolved.generated}`;
              relRef(b, "./inputs", fn);
              encoded = `${fn}(item, ${itemP})`;
            } else if (argResolved.kind === "enum") {
              const helper = enumHelper(plan, argResolved.original);
              const toWire = relRef(b, "./enums", helper.toWire);
              encoded = `${toWire}(item)`;
            } else {
              encoded = encodeScalarExpr(b, argResolved.scalar!, "item", itemP);
            }
            if (elemNullable) {
              ls.push(`${indent}  if (item === null || item === undefined) {`);
              ls.push(`${indent}    ${vName}.push(null);`);
              ls.push(`${indent}  } else {`);
              ls.push(`${indent}    ${vName}.push(${encoded});`);
              ls.push(`${indent}  }`);
            } else {
              ls.push(`${indent}  ${vName}.push(${encoded});`);
            }
            ls.push(`${indent}}`);
            return { lines: ls, expr: vName };
          };
          if (ap.arg.isNonNull) {
            const enc = encodeArgValue(valueRef, pathExpr, `wire_${ap.generatedName}`, "        ");
            lines.push(...enc.lines);
            lines.push(`        variables[${arkString(ap.wireName)}] = ${enc.expr};`);
          } else {
            lines.push(`        if (${valueRef} !== undefined) {`);
            lines.push(`          if (${valueRef} === null) {`);
            lines.push(`            variables[${arkString(ap.wireName)}] = null;`);
            lines.push("          } else {");
            const enc = encodeArgValue(valueRef, pathExpr, `wire_${ap.generatedName}`, "            ");
            lines.push(...enc.lines);
            lines.push(`            variables[${arkString(ap.wireName)}] = ${enc.expr};`);
            lines.push("          }");
            lines.push("        }");
          }
        }
        lines.push("        return variables;");
        lines.push("      },");
        lines.push(`      ${decode},`);
        lines.push("      options,");
        lines.push("    );");
      }
      lines.push("  }");
    }
    lines.push("}");
    blocks.push(lines.join("\n"));
  }
  b.lines = blocks.join("\n\n").split("\n");
  return finalizeBuilder(b, plan.ir);
}

function operatorInstanceExpr(
  b: FileBuilder,
  plan: Plan,
  ep: EntityPlan,
  qf: QueryFieldPlan,
): string {
  const fieldsClass = ep.fieldsClass;
  if (qf.operatorClass === "EnumFieldOperators") {
    const sym = plan.symbols.get(qf.enumName!);
    if (!sym || sym.kind !== "enum") fail({ domain: plan.ir.domain, type: ep.entity.name, field: qf.wireName }, "枚举符号缺失", `enum=${qf.enumName}`);
    const enumGen = sym.generated;
    relRef(b, "./enums", enumGen);
    const helper = enumHelper(plan, sym.original);
    const toWire = relRef(b, "./enums", helper.toWire);
    sdkRef(b, "EnumFieldOperators");
    return `new EnumFieldOperators<${fieldsClass}, ${enumGen}>(${arkString(qf.wireName)}, this, ${toWire})`;
  }
  sdkRef(b, qf.operatorClass);
  return `new ${qf.operatorClass}<${fieldsClass}>(${arkString(qf.wireName)}, this)`;
}

function renderQueryBuilders(plan: Plan): string {
  const b = newBuilder();
  const blocks: string[] = [];
  for (const ep of plan.entities) {
    const entity = ep.entity;
    const entityClass = ep.entityGenerated;
    const sym = plan.symbols.get(entity.name);
    if (!sym) fail({ domain: plan.ir.domain, type: entity.name }, "实体类型缺失", `entity=${entity.name}`);
    relRef(b, "./models", entityClass);
    const lines: string[] = [];
    lines.push(`/** Typed operators for every filterable field of ${entityClass}. */`);
    lines.push(`export class ${ep.fieldsClass} {`);
    for (const qf of ep.fields) {
      lines.push(`  get ${qf.getterName}(): ${qf.operatorClass}${qf.operatorClass === "EnumFieldOperators" ? `<${ep.fieldsClass}, ${plan.symbols.get(qf.enumName!)!.generated}>` : `<${ep.fieldsClass}>`} {`);
      lines.push(`    return ${operatorInstanceExpr(b, plan, ep, qf)};`);
      lines.push("  }");
    }
    lines.push("}");
    lines.push("");
    lines.push(`export class ${ep.selectClass} {`);
    for (const qf of ep.fields) {
      sdkRef(b, "SelectFieldToken");
      lines.push(`  get ${qf.getterName}(): SelectFieldToken {`);
      lines.push(`    return new SelectFieldToken(${arkString(qf.wireName)});`);
      lines.push("  }");
    }
    lines.push("}");
    lines.push("");
    lines.push(`export class ${ep.builderClass} extends QueryBuilderBase<${entityClass}> {`);
    sdkRef(b, "QueryBuilderBase");
    sdkRef(b, "TkwfContext");
    sdkRef(b, "PredicateNode");
    sdkRef(b, "GroupBuilder");
    sdkRef(b, "SortNode");
    sdkRef(b, "SelectFieldToken");
    sdkRef(b, "TkwfCallOptions");
    sdkRef(b, "TkwfPagedResponse");
    sdkRef(b, "decodeWireObject");
    lines.push("  constructor(context: TkwfContext) {");
    lines.push("    super(");
    lines.push("      context,");
    lines.push(`      ${arkString(entity.resolverField)},`);
    lines.push("      [");
    for (const df of entity.defaultFields) lines.push(`        ${arkString(df)},`);
    lines.push("      ],");
    lines.push(`      (json: Object | null): ${entityClass} =>`);
    lines.push(`        ${entityClass}.fromJson(decodeWireObject(json, ${arkString(entityClass)}), ${arkString(entityClass)}),`);
    lines.push("    );");
    lines.push("  }");
    lines.push("");
    lines.push(`  newInstance(): QueryBuilderBase<${entityClass}> {`);
    lines.push(`    return new ${ep.builderClass}(this.context);`);
    lines.push("  }");
    lines.push("");
    lines.push(`  where(`);
    lines.push(`    predicate: (fields: ${ep.fieldsClass}) => PredicateNode<${ep.fieldsClass}>,`);
    lines.push(`  ): ${ep.builderClass} {`);
    lines.push(`    const fields = new ${ep.fieldsClass}();`);
    lines.push("    this.addPredicateFilter(predicate(fields).toFilter());");
    lines.push("    return this;");
    lines.push("  }");
    lines.push("");
    lines.push(`  whereGroup(`);
    lines.push(`    build: (group: GroupBuilder<${ep.fieldsClass}>) => void,`);
    lines.push(`  ): ${ep.builderClass} {`);
    lines.push(`    const fields = new ${ep.fieldsClass}();`);
    lines.push(`    const group = new GroupBuilder<${ep.fieldsClass}>();`);
    lines.push("    build(group);");
    lines.push("    const filter = group.build(fields);");
    lines.push("    if (Object.keys(filter).length > 0) {");
    lines.push("      this.addPredicateFilter(filter);");
    lines.push("    }");
    lines.push("    return this;");
    lines.push("  }");
    lines.push("");
    lines.push("  orderBy(");
    lines.push(`    selector: (fields: ${ep.fieldsClass}) => SortNode,`);
    lines.push(`  ): ${ep.builderClass} {`);
    lines.push(`    const node = selector(new ${ep.fieldsClass}());`);
    lines.push("    this.setSort(node.field, node.isDesc);");
    lines.push("    return this;");
    lines.push("  }");
    lines.push("");
    lines.push("  thenBy(");
    lines.push(`    selector: (fields: ${ep.fieldsClass}) => SortNode,`);
    lines.push(`  ): ${ep.builderClass} {`);
    lines.push(`    const node = selector(new ${ep.fieldsClass}());`);
    lines.push("    this.addSort(node.field, node.isDesc);");
    lines.push("    return this;");
    lines.push("  }");
    lines.push("");
    lines.push(`  orderByField(field: string, direction: string = 'ASC'): ${ep.builderClass} {`);
    lines.push("    this.applyOrderByField(field, direction);");
    lines.push("    return this;");
    lines.push("  }");
    lines.push("");
    lines.push(`  thenByField(field: string, direction: string = 'ASC'): ${ep.builderClass} {`);
    lines.push("    this.applyThenByField(field, direction);");
    lines.push("    return this;");
    lines.push("  }");
    lines.push("");
    lines.push("  select(");
    lines.push(`    selector: (fields: ${ep.selectClass}) => Array<SelectFieldToken>,`);
    lines.push(`  ): ${ep.builderClass} {`);
    lines.push(`    const tokens = selector(new ${ep.selectClass}());`);
    lines.push("    const names: Array<string> = [];");
    lines.push("    for (const token of tokens) {");
    lines.push("      names.push(token.name);");
    lines.push("    }");
    lines.push("    this.setSelectedFields(names);");
    lines.push("    return this;");
    lines.push("  }");
    lines.push("");
    lines.push(`  page(page: number, pageSize: number = 20): ${ep.builderClass} {`);
    lines.push("    this.applyPage(page, pageSize);");
    lines.push("    return this;");
    lines.push("  }");
    lines.push("");
    lines.push(`  nextPage(pageSize: number | null = null): ${ep.builderClass} {`);
    lines.push("    this.advancePage(pageSize);");
    lines.push("    return this;");
    lines.push("  }");
    lines.push("");
    lines.push(`  prevPage(pageSize: number | null = null): ${ep.builderClass} {`);
    lines.push("    this.retreatPage(pageSize);");
    lines.push("    return this;");
    lines.push("  }");
    lines.push("");
    lines.push(`  take(count: number): ${ep.builderClass} {`);
    lines.push("    this.applyTake(count);");
    lines.push("    return this;");
    lines.push("  }");
    lines.push("");
    lines.push(`  clone(): ${ep.builderClass} {`);
    lines.push("    const cloned = this.cloneBuilder();");
    lines.push(`    return cloned as ${ep.builderClass};`);
    lines.push("  }");
    lines.push("");
    lines.push("  toPage(");
    lines.push("    options: TkwfCallOptions | null = null,");
    lines.push(`  ): Promise<TkwfPagedResponse<${entityClass}>> {`);
    lines.push("    return this.executePage(options);");
    lines.push("  }");
    lines.push("");
    lines.push("  toList(");
    lines.push("    options: TkwfCallOptions | null = null,");
    lines.push(`  ): Promise<Array<${entityClass}>> {`);
    lines.push("    return this.executeList(options);");
    lines.push("  }");
    lines.push("");
    lines.push("  count(options: TkwfCallOptions | null = null): Promise<number> {");
    lines.push("    return this.executeCount(options);");
    lines.push("  }");
    lines.push("}");
    blocks.push(lines.join("\n"));
  }
  b.lines = blocks.join("\n\n").split("\n");
  return finalizeBuilder(b, plan.ir);
}

function renderApi(plan: Plan): string {
  const b = newBuilder();
  const lines: string[] = [];
  const services = [...plan.services].sort((a, b2) => cmp(a.className, b2.className));
  const entities = [...plan.entities].sort((a, b2) => cmp(a.entity.name, b2.entity.name));
  sdkRef(b, "TkwfContext");
  sdkRef(b, "TkwfHost");
  for (const svc of services) relRef(b, "./services", svc.className);
  for (const ep of entities) relRef(b, "./query_builders", ep.builderClass);
  lines.push(`export class ${plan.aggregateClassName} {`);
  lines.push("  readonly context: TkwfContext;");
  for (const svc of services) {
    lines.push(`  readonly ${svc.apiField}: ${svc.className};`);
  }
  lines.push("");
  lines.push("  constructor(context: TkwfContext) {");
  lines.push("    this.context = context;");
  for (const svc of services) {
    lines.push(`    this.${svc.apiField} = new ${svc.className}(context);`);
  }
  lines.push("  }");
  lines.push("");
  lines.push(`  static fromHost(host: TkwfHost): ${plan.aggregateClassName} {`);
  lines.push(`    return new ${plan.aggregateClassName}(host.context);`);
  lines.push("  }");
  for (const ep of entities) {
    lines.push("");
    lines.push(`  ${apiQueryMethodName(plan, ep)}(): ${ep.builderClass} {`);
    lines.push(`    return new ${ep.builderClass}(this.context);`);
    lines.push("  }");
  }
  lines.push("}");
  b.lines = lines;
  return finalizeBuilder(b, plan.ir);
}

function apiQueryMethodName(plan: Plan, ep: EntityPlan): string {
  // Recompute deterministically in the same order as buildPlan: API used set starts with context; services consumed in className sort.
  const services = [...plan.services].sort((a, b2) => cmp(a.className, b2.className));
  const apiUsed = new Set<string>(["context", ...services.map((s) => s.apiField)]);
  // In buildPlan services were allocated in serviceGroups order (original group) not className sort; but final names are fixed;
  // factories in buildPlan were allocated in plan.entities order (name sorted), same as entities sorted here.
  const entities = [...plan.entities].sort((a, b2) => cmp(a.entity.name, b2.entity.name));
  for (const e of entities) {
    const natural = `${lowerFirst(e.entityGenerated)}Query`;
    let cand = natural;
    if (!validGraphQLName(cand)) cand = sanitizeIdent(cand);
    if (API_MEMBER_RESERVED.has(cand)) cand = cand + "_";
    while (apiUsed.has(cand)) cand = cand + "_";
    apiUsed.add(cand);
    if (e.entity.name === ep.entity.name) return cand;
  }
  return `${lowerFirst(ep.entityGenerated)}Query`;
}

const CONSUMER_ERROR_CODE_PATTERN = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/;

interface ConsumerErrorCodeEntry {
  name: string;
  code: string;
}

function consumerLowerCamelName(code: string): string {
  const parts = code.split("_").map((part) => part.toLowerCase());
  return parts
    .map((part, index) =>
      index === 0 ? part : part.charAt(0).toUpperCase() + part.slice(1),
    )
    .join("");
}

function collectConsumerErrorCodes(plan: Plan): ConsumerErrorCodeEntry[] {
  const raw = plan.ir.errorCodes.filter((entry) => entry.category === "consumer");
  if (raw.length === 0) return [];
  const ctx: ErrCtx = { domain: plan.ir.domain };
  const topLevel = new Set<string>([
    "TkwfOperations",
    "TkwfContractManifest",
  ]);
  for (const list of [plan.modelTypes, plan.inputTypes, plan.enumTypes]) {
    for (const sym of list) {
      topLevel.add(sym.generated);
      if (sym.kind === "enum") {
        const helper = enumHelper(plan, sym.original);
        topLevel.add(helper.fromWire);
        topLevel.add(helper.toWire);
      }
    }
  }
  for (const op of plan.operations) {
    if (op.argsInterfaceName) topLevel.add(op.argsInterfaceName);
  }
  for (const svc of plan.services) topLevel.add(svc.className);
  for (const ep of plan.entities) {
    topLevel.add(ep.fieldsClass);
    topLevel.add(ep.selectClass);
    topLevel.add(ep.builderClass);
  }
  topLevel.add(plan.aggregateClassName);
  if (topLevel.has("TkwfContractErrorCodes")) {
    fail(
      ctx,
      "生成顶层符号与开放错误码常量类名 TkwfContractErrorCodes 冲突（config.errorCodes）",
      "class=TkwfContractErrorCodes",
    );
  }
  const sorted = raw.slice().sort((a, b) => cmp(a.code, b.code));
  const reserved = new Set<string>(ERROR_CODE_MEMBER_RESERVED);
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
      fail(
        ctx,
        `IR 开放错误码 "${String(code)}" 非法（须 SCREAMING_SNAKE_CASE 且长度 ≤128）`,
        `code=${JSON.stringify(code)}`,
      );
    }
    if (seenCodes.has(code)) {
      fail(ctx, `IR 开放错误码重复 "${code}"`, `code=${code}`);
    }
    seenCodes.add(code);
    const name = consumerLowerCamelName(code);
    if (reserved.has(name)) {
      fail(
        ctx,
        `开放错误码 "${code}" 派生成员名 "${name}" 命中保留字或固定成员（all/serverCodeMap/Object·Function 内置成员）`,
        `code=${code}; name=${name}`,
      );
    }
    const previous = seenNames.get(name);
    if (previous !== undefined) {
      fail(
        ctx,
        `开放错误码 "${previous}" 与 "${code}" 派生成员名冲突（${name}）`,
        `code=${code}; previous=${previous}; name=${name}`,
      );
    }
    seenNames.set(name, code);
    out.push({ name, code });
  }
  return out;
}

function renderManifest(plan: Plan): string {
  const ir = plan.ir;
  const lines: string[] = [];
  lines.push("/** Contract manifest used by CI parity checks and consumer diagnostics. */");
  lines.push("export interface TkwfRestBinding {");
  lines.push("  name: string;");
  lines.push("  source: string;");
  lines.push("  wireName: string;");
  lines.push("  isBodyWrapper: boolean;");
  lines.push("}");
  lines.push("");
  lines.push("export interface TkwfRestOperationMeta {");
  lines.push("  method: string;");
  lines.push("  route: string;");
  lines.push("  moduleKey: string;");
  lines.push("  moduleDefaultPrefix: string;");
  lines.push("  subDomain?: string;");
  lines.push("  subDomainRoutePrefix?: string;");
  lines.push("  bindings: Array<TkwfRestBinding>;");
  lines.push("}");
  lines.push("");
  lines.push("export class TkwfContractManifest {");
  lines.push("  static readonly irSchemaVersion: number = 1;");
  lines.push(`  static readonly schemaVersion: number = ${typeof ir.schemaVersion === "number" ? ir.schemaVersion : 1};`);
  lines.push(`  static readonly domain: string = ${arkString(ir.domain)};`);
  lines.push(`  static readonly schemaHash: string = ${arkString(ir.schemaHash)};`);
  lines.push(`  static readonly contractHash: string = ${arkString(ir.contractHash)};`);
  lines.push(`  static readonly generator: string = ${arkString(`${ARKTS_CODEGEN_GENERATOR} v${ARKTS_CODEGEN_VERSION}`)};`);
  lines.push(`  static readonly operationCount: number = ${ir.operations.length};`);
  lines.push(`  static readonly typeCount: number = ${plan.modelTypes.length + plan.inputTypes.length};`);
  lines.push(`  static readonly enumCount: number = ${plan.enumTypes.length};`);
  lines.push(`  static readonly queryableEntityCount: number = ${ir.queryableEntities.length};`);
  lines.push(`  static readonly errorCodeCount: number = ${ir.errorCodes.length};`);
  lines.push("  static readonly services: Array<string> = [");
  for (const svc of [...plan.services].map((s) => s.className).sort(cmp)) lines.push(`    ${arkString(svc)},`);
  lines.push("  ];");
  lines.push("  static readonly operations: Array<string> = [");
  for (const op of [...ir.operations].map((o) => o.field).sort(cmp)) lines.push(`    ${arkString(op)},`);
  lines.push("  ];");
  lines.push("  static readonly types: Array<string> = [");
  for (const t of [...ir.types].filter((t) => !(t.kind === "object" && SKIP_TYPES.has(t.name))).map((t) => t.name).sort(cmp)) lines.push(`    ${arkString(t)},`);
  lines.push("  ];");
  lines.push("  static readonly enums: Array<string> = [");
  for (const e of [...ir.enums].map((e) => e.name).sort(cmp)) lines.push(`    ${arkString(e)},`);
  lines.push("  ];");
  lines.push("  static readonly queryableEntities: Array<string> = [");
  for (const e of [...ir.queryableEntities].map((e) => e.name).sort(cmp)) lines.push(`    ${arkString(e)},`);
  lines.push("  ];");
  lines.push("  static readonly aliases: Record<string, string> = {");
  for (const key of [...plan.aliases.keys()].sort(cmp)) {
    lines.push(`    ${arkString(key)}: ${arkString(plan.aliases.get(key)!)},`);
  }
  lines.push("  };");
  const restOps = ir.operations
    .filter((o) => o.rest != null)
    .slice()
    .sort((a, b) => cmp(a.field, b.field));
  if (restOps.length === 0) {
    lines.push("  static readonly restOperations: Record<string, TkwfRestOperationMeta> = {};");
  } else {
    lines.push("  static readonly restOperations: Record<string, TkwfRestOperationMeta> = {");
    for (const op of restOps) {
      const rest = op.rest;
      if (rest == null) continue;
      lines.push(`    ${arkString(op.field)}: {`);
      lines.push(`      method: ${arkString(rest.method)},`);
      lines.push(`      route: ${arkString(rest.route)},`);
      lines.push(`      moduleKey: ${arkString(rest.moduleKey)},`);
      lines.push(`      moduleDefaultPrefix: ${arkString(rest.moduleDefaultPrefix)},`);
      if (rest.subDomain !== undefined) lines.push(`      subDomain: ${arkString(rest.subDomain)},`);
      if (rest.subDomainRoutePrefix !== undefined) {
        lines.push(`      subDomainRoutePrefix: ${arkString(rest.subDomainRoutePrefix)},`);
      }
      if (rest.bindings.length === 0) {
        lines.push("      bindings: [],");
      } else {
        lines.push("      bindings: [");
        for (const binding of rest.bindings) {
          lines.push(
            `        { name: ${arkString(binding.name)}, source: ${arkString(binding.source)}, ` +
              `wireName: ${arkString(binding.wireName)}, isBodyWrapper: ${binding.isBodyWrapper ? "true" : "false"} },`,
          );
        }
        lines.push("      ],");
      }
      lines.push("    },");
    }
    lines.push("  };");
  }
  lines.push("}");
  const consumerErrorCodes = collectConsumerErrorCodes(plan);
  if (consumerErrorCodes.length > 0) {
    lines.push("");
    lines.push("/** Consumer-declared open business error codes (config.errorCodes). */");
    lines.push("export class TkwfContractErrorCodes {");
    for (const entry of consumerErrorCodes) {
      lines.push(`  static readonly ${entry.name}: string = ${arkString(entry.code)};`);
    }
    lines.push("  static readonly all: Array<string> = [");
    for (const entry of consumerErrorCodes) {
      lines.push(`    ${arkString(entry.code)},`);
    }
    lines.push("  ];");
    lines.push("}");
  }
  const b = newBuilder();
  b.lines = lines;
  return finalizeBuilder(b, ir);
}

function renderBarrel(plan: Plan): string {
  const lines: string[] = [];
  // enums
  if (plan.enumTypes.length > 0) {
    const names: string[] = [];
    for (const sym of plan.enumTypes) {
      names.push(sym.generated);
      const helper = enumHelper(plan, sym.original);
      names.push(helper.fromWire, helper.toWire);
    }
    names.sort(cmp);
    lines.push("export {");
    for (const n of names) lines.push(`  ${n},`);
    lines.push("} from './enums';");
    lines.push("");
  }
  if (plan.modelTypes.length > 0) {
    lines.push("export {");
    for (const sym of [...plan.modelTypes].map((x) => x.generated).sort(cmp)) lines.push(`  ${sym},`);
    lines.push("} from './models';");
    lines.push("");
  }
  if (plan.inputTypes.length > 0) {
    lines.push("export {");
    for (const sym of [...plan.inputTypes].map((x) => x.generated).sort(cmp)) lines.push(`  ${sym},`);
    lines.push("} from './inputs';");
    lines.push("");
  }
  lines.push("export { TkwfOperations } from './operations';");
  lines.push("");
  // services Args + service classes
  const serviceNames: string[] = [];
  for (const op of plan.operations) if (op.argsInterfaceName) serviceNames.push(op.argsInterfaceName);
  for (const svc of plan.services) serviceNames.push(svc.className);
  if (serviceNames.length > 0) {
    lines.push("export {");
    for (const n of [...new Set(serviceNames)].sort(cmp)) lines.push(`  ${n},`);
    lines.push("} from './services';");
    lines.push("");
  }
  if (plan.entities.length > 0) {
    const names: string[] = [];
    for (const ep of plan.entities) names.push(ep.fieldsClass, ep.selectClass, ep.builderClass);
    lines.push("export {");
    for (const n of names.sort(cmp)) lines.push(`  ${n},`);
    lines.push("} from './query_builders';");
    lines.push("");
  }
  lines.push(`export { ${plan.aggregateClassName} } from './api';`);
  const consumerErrorCodes = collectConsumerErrorCodes(plan);
  if (consumerErrorCodes.length > 0) {
    lines.push("export { TkwfContractManifest, TkwfContractErrorCodes } from './manifest';");
  } else {
    lines.push("export { TkwfContractManifest } from './manifest';");
  }
  lines.push("");
  const b = newBuilder();
  b.lines = lines;
  return finalizeBuilder(b, plan.ir);
}

/** Render the 9 ArkTS contract files from the shared contract IR (IR only). */
export function renderArktsContract(ir: ContractIR): Record<string, string> {
  const plan = buildPlan(ir);
  return {
    "enums.ets": renderEnums(plan),
    "models.ets": renderModels(plan),
    "inputs.ets": renderInputs(plan),
    "operations.ets": renderOperations(plan),
    "services.ets": renderServices(plan),
    "query_builders.ets": renderQueryBuilders(plan),
    "api.ets": renderApi(plan),
    "manifest.ets": renderManifest(plan),
    "Index.ets": renderBarrel(plan),
  };
}

/** Render tkwf_sdk/src/main/ets/generated/server_error_codes.ets from error-codes.json. */
export function renderArktsServerErrorCodes(errorCodes: ErrorCodesLike): string {
  if (!isRecord(errorCodes) || !Array.isArray(errorCodes.codes) || errorCodes.codes.length === 0) {
    throw new ArktsEmitError("[tkwf-arkts] domain=- operation=- type=- field=-: error-codes codes 为空，无法生成 ArkTS 常量 (evidence: codes=" + JSON.stringify(errorCodes?.codes) + ")");
  }
  if (errorCodes.schemaVersion !== 2) {
    throw new ArktsEmitError(`[tkwf-arkts] domain=- operation=- type=- field=-: 不支持的 error-codes.schemaVersion (evidence: schemaVersion=${JSON.stringify(errorCodes.schemaVersion)})`);
  }
  interface Entry { name: string; code: string; constant: string; clientOnly: boolean; }
  const entries: Entry[] = [];
  const seenNames = new Set<string>();
  const seenCodes = new Set<string>();
  const seenConstants = new Set<string>();
  for (let i = 0; i < errorCodes.codes.length; i++) {
    const c = errorCodes.codes[i];
    if (!isRecord(c)) {
      throw new ArktsEmitError(`[tkwf-arkts] domain=- operation=- type=- field=-: error-codes.codes[${i}] 必须为对象 (evidence: entry=${JSON.stringify(c)})`);
    }
    if (typeof c.name !== "string" || !c.name.trim()) throw new ArktsEmitError(`[tkwf-arkts] domain=- operation=- type=- field=-: error-codes.codes[${i}].name 缺失 (evidence: name=${JSON.stringify(c.name)})`);
    if (typeof c.code !== "string" || !/^[A-Z][A-Z0-9_]*$/.test(c.code)) {
      throw new ArktsEmitError(`[tkwf-arkts] domain=- operation=- type=- field=-: error-codes code "${String(c.code)}" 非法（须 UPPER_SNAKE_CASE）(evidence: name=${c.name}; code=${JSON.stringify(c.code)})`);
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(c.name) || ERROR_CODE_MEMBER_RESERVED.has(lowerFirst(c.name))) {
      throw new ArktsEmitError(`[tkwf-arkts] domain=- operation=- type=- field=-: error-codes name "${c.name}" 不是可生成常量名的合法标识符或与固定成员冲突 (evidence: name=${c.name}; code=${c.code})`);
    }
    if (c.clientOnly !== undefined && typeof c.clientOnly !== "boolean") {
      throw new ArktsEmitError(`[tkwf-arkts] domain=- operation=- type=- field=-: error-codes clientOnly 必须为 boolean (evidence: name=${c.name}; clientOnly=${JSON.stringify(c.clientOnly)})`);
    }
    if (seenNames.has(c.name)) throw new ArktsEmitError(`[tkwf-arkts] domain=- operation=- type=- field=-: error-codes 重复 name "${c.name}" (evidence: code=${c.code})`);
    if (seenCodes.has(c.code)) throw new ArktsEmitError(`[tkwf-arkts] domain=- operation=- type=- field=-: error-codes 重复 code "${c.code}" (evidence: name=${c.name})`);
    seenNames.add(c.name);
    seenCodes.add(c.code);
    const constant = lowerFirst(c.name);
    if (seenConstants.has(constant)) {
      throw new ArktsEmitError(`[tkwf-arkts] domain=- operation=- type=- field=-: error-codes 常量名重复 "${constant}" (evidence: name=${c.name}; code=${c.code})`);
    }
    seenConstants.add(constant);
    entries.push({ name: c.name, code: c.code, constant, clientOnly: c.clientOnly === true });
  }
  const lines: string[] = [
    `// GENERATED — DO NOT EDIT. generator=${ARKTS_CODEGEN_GENERATOR} v${ARKTS_CODEGEN_VERSION} codeCount=${entries.length}`,
    "// Generated from `error-codes.json` (single source: DomainException.ErrorCodes).",
    "",
    "export class TkwfServerErrorCodes {",
  ];
  for (const e of entries) {
    lines.push(`  static readonly ${e.constant}: string = ${arkString(e.code)};`);
  }
  lines.push("");
  lines.push("  /** All declared server codes in declaration order. */");
  lines.push("  static readonly all: Array<string> = [");
  for (const e of entries) lines.push(`    ${arkString(e.code)},`);
  lines.push("  ];");
  lines.push("");
  lines.push("  /** Wire code -> canonical code map (clientOnly entries excluded). */");
  lines.push("  static readonly serverCodeMap: Record<string, string> = {");
  for (const e of entries) {
    if (e.clientOnly) continue;
    lines.push(`    ${arkString(e.code)}: ${arkString(e.code)},`);
  }
  lines.push("  };");
  lines.push("}");
  lines.push("");
  return lines.join("\n");
}
