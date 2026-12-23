// v4.10.184: 已知 GraphQL 标量单源注册表（P2）。
// 唯一权威定义：标量名 → TS 类型 + 线形态（wire）；TS_SCALAR_MAP / DEFAULT_SCALAR_WIRES /
// KNOWN_SCALAR_NAMES / GraphQLScalar 均由此派生，禁止在各 emitter/parser 中另维护名单。
// 键序即 IR scalarWires 输出键序（确定性）；新增标量只改此处。

export type IrScalarWire = "string" | "number" | "bigint" | "boolean" | "decimal" | "date-time" | "date" | "any";

export interface KnownScalarDef {
  readonly ts: string;
  readonly wire: IrScalarWire;
}

export const KNOWN_SCALARS = {
  String: { ts: "string", wire: "string" },
  ID: { ts: "string", wire: "string" },
  UUID: { ts: "string", wire: "string" },
  Url: { ts: "string", wire: "string" },
  URL: { ts: "string", wire: "string" },
  Int: { ts: "number", wire: "number" },
  Float: { ts: "number", wire: "number" },
  Byte: { ts: "number", wire: "number" },
  Short: { ts: "number", wire: "number" },
  UnsignedByte: { ts: "number", wire: "number" },
  Long: { ts: "number", wire: "bigint" },
  Decimal: { ts: "string", wire: "decimal" },
  DateTime: { ts: "string", wire: "date-time" },
  LocalDate: { ts: "string", wire: "date" },
  Boolean: { ts: "boolean", wire: "boolean" },
  Any: { ts: "unknown", wire: "any" },
  JSON: { ts: "unknown", wire: "any" },
} as const satisfies Record<string, KnownScalarDef>;

/** 已知 GraphQL 标量名联合（schema-parser 的 GraphQLScalar 由此派生）。 */
export type KnownScalarName = keyof typeof KNOWN_SCALARS;

export const KNOWN_SCALAR_NAMES: ReadonlySet<string> = new Set(Object.keys(KNOWN_SCALARS));

/** GraphQL 标量 → TypeScript 类型默认映射（可由 IR.scalars / config.scalars 覆盖）。 */
export const TS_SCALAR_MAP: Record<string, string> = Object.fromEntries(
  Object.entries(KNOWN_SCALARS).map(([name, def]) => [name, def.ts]),
);

/** 已知 GraphQL 标量 → 线形态单源映射（IR scalarWires 全量输出）。 */
export const DEFAULT_SCALAR_WIRES: Record<string, IrScalarWire> = Object.fromEntries(
  Object.entries(KNOWN_SCALARS).map(([name, def]) => [name, def.wire]),
);
