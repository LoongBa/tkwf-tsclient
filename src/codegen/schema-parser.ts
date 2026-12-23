// V1.0.6: GraphQL schema 解析器。
// 将 schema.graphql SDL 文本解析为结构化中间模型 ParsedSchema，
// 供消费端同时驱动 ts-client.g.ts 和 GraphQL_Api.md 生成。
//
// 依赖：graphql 包（optional peerDependency），运行时动态 import。

import type {
  DocumentNode,
  ObjectTypeDefinitionNode, InputObjectTypeDefinitionNode,
  InterfaceTypeDefinitionNode, EnumTypeDefinitionNode,
  FieldDefinitionNode, InputValueDefinitionNode,
  TypeNode, NamedTypeNode, ListTypeNode, NonNullTypeNode,
  StringValueNode,
  UnionTypeDefinitionNode,
  ScalarTypeDefinitionNode,
} from "graphql";
import { KNOWN_SCALAR_NAMES, type KnownScalarName } from "./scalar-registry.js";

// ── 导出类型 ──

/** v4.10.184: 已知标量联合由单源注册表派生（不再手写名单，含 UnsignedByte/Any/Url）。 */
export type GraphQLScalar = KnownScalarName;

export interface ParsedArg {
  name: string;
  gqlType: string;
  isNonNull: boolean;
  isList: boolean;
  /** 列表元素是否非空（`[Int!]` 的 `!`），仅 isList=true 时有效 */
  listElemNonNull?: boolean;
  /** 嵌套列表（列表深度 > 1，如 `[[Int]]`）；ArkTS emitter 以此 fail-loud（additive，缺省省略） */
  nestedList?: true;
  defaultValue?: string;
}

export interface ParsedOperation {
  name: string;
  kind: "query" | "mutation";
  args: ParsedArg[];
  returnType: string;
  returnIsList: boolean;
  returnIsNonNull: boolean;
  /** 返回列表元素是否非空（`[T!]` 的 `!`），仅 returnIsList=true 时有效 */
  returnListElemNonNull: boolean;
  /** 返回类型为嵌套列表（additive，缺省省略） */
  nestedList?: true;
  description?: string;
}

export interface ParsedField {
  name: string;
  gqlType: string;
  isNonNull: boolean;
  isList: boolean;
  /** 列表元素是否非空（`[T!]` 的 `!`），仅 isList=true 时有效（v4.10.169 S1 审核 MAJOR-2） */
  listElemNonNull?: boolean;
  /** 嵌套列表（additive，缺省省略） */
  nestedList?: true;
  description?: string;
  isScalar: boolean;
}

export interface ParsedType {
  name: string;
  kind: "object" | "interface" | "input" | "enum";
  fields: ParsedField[];
  enumValues?: string[];
  /** v4.10.170：输入类型带 `@oneOf` 指令（additive，缺省省略） */
  oneOf?: true;
  /** v4.10.170：SDL `implements A & B`（additive，缺省省略） */
  implements?: string[];
  description?: string;
}

export interface ParsedSchema {
  operations: ParsedOperation[];
  types: ParsedType[];
  /** v4.10.170：SDL union 类型名（additive，无 union 时省略） */
  unions?: string[];
  /** v4.10.184：SDL 声明的 `scalar X` 名称（additive；无声明时省略；声明顺序去重） */
  scalars?: string[];
  source: string;
}

// ── 类型解包辅助 ──

function isListWrapperType(t: TypeNode): boolean {
  if (t.kind === "ListType") return true;
  if (t.kind === "NonNullType") return (t as NonNullTypeNode).type.kind === "ListType";
  return false;
}

function stripWrapper(t: TypeNode): { namedType: string; isNonNull: boolean; isList: boolean; listElemNonNull: boolean; nestedList: boolean } {
  let isOuterNonNull = false;
  let isOuterList = false;
  let listElemNonNull = false;
  let nestedList = false;
  let current: TypeNode = t;

  // 剥外层非空
  if (current.kind === "NonNullType") {
    isOuterNonNull = true;
    current = (current as NonNullTypeNode).type;
  }

  // 剥外层列表
  if (current.kind === "ListType") {
    isOuterList = true;
    current = (current as ListTypeNode).type;

    // 列表元素非空：[Type!]
    if (current.kind === "NonNullType") {
      listElemNonNull = true;
      current = (current as NonNullTypeNode).type;
    }
    // 嵌套列表（additive 标记，供上层 emitter fail-loud；保持既有单层解析行为）
    if (isListWrapperType(current)) {
      nestedList = true;
    }
  } else if (isListWrapperType(current)) {
    nestedList = true;
  }

  const namedType = current.kind === "NamedType"
    ? (current as NamedTypeNode).name.value
    : extractNamedType(current);

  return { namedType, isNonNull: isOuterNonNull, isList: isOuterList, listElemNonNull, nestedList };
}

function extractNamedType(t: TypeNode): string {
  if (t.kind === "NamedType") return (t as NamedTypeNode).name.value;
  if (t.kind === "NonNullType") return extractNamedType((t as NonNullTypeNode).type);
  if (t.kind === "ListType") return extractNamedType((t as ListTypeNode).type);
  return "Unknown";
}

function getDescription(node: { description?: StringValueNode | null; leadingComments?: string }): string | undefined {
  return node.description?.value ?? undefined;
}

// ── 字段解析 ──

interface FieldParseResult { name: string; gqlType: string; isNonNull: boolean; isList: boolean; listElemNonNull: boolean; nestedList: boolean; description?: string }

function parseField(field: FieldDefinitionNode): FieldParseResult {
  const { namedType, isNonNull, isList, listElemNonNull, nestedList } = stripWrapper(field.type);
  return {
    name: field.name.value,
    gqlType: namedType,
    isNonNull,
    isList,
    listElemNonNull,
    nestedList,
    description: getDescription(field),
  };
}

function parseFieldFromInputValue(field: InputValueDefinitionNode): FieldParseResult {
  const { namedType, isNonNull, isList, listElemNonNull, nestedList } = stripWrapper(field.type);
  return {
    name: field.name.value,
    gqlType: namedType,
    isNonNull,
    isList,
    listElemNonNull,
    nestedList,
    description: getDescription(field),
  };
}

function parseArg(arg: InputValueDefinitionNode): ParsedArg {
  const { namedType, isNonNull, isList, listElemNonNull, nestedList } = stripWrapper(arg.type);
  let defaultValue: string | undefined;
  if (arg.defaultValue) {
    switch (arg.defaultValue.kind) {
      case "IntValue": case "FloatValue": case "StringValue":
      case "BooleanValue": case "EnumValue":
        defaultValue = (arg.defaultValue as any).value;
        break;
      case "NullValue":
        defaultValue = "null";
        break;
      case "ListValue":
        defaultValue = "[]";
        break;
      case "ObjectValue":
        defaultValue = "{}";
        break;
    }
  }
  return {
    name: arg.name.value,
    gqlType: namedType,
    isNonNull,
    isList,
    listElemNonNull,
    ...(nestedList ? { nestedList: true as const } : {}),
    defaultValue,
  };
}

function parseDirectiveNames(node: { directives?: ReadonlyArray<{ name: { value: string } }> }): string[] {
  return (node.directives ?? []).map((d) => d.name.value);
}

function parseInterfaceNames(node: { interfaces?: ReadonlyArray<{ name: { value: string } }> }): string[] {
  return (node.interfaces ?? []).map((i) => i.name.value);
}

// ── 类型定义解析 ──

function withFieldMeta(field: FieldParseResult, isScalar: boolean): ParsedField {
  return {
    name: field.name,
    gqlType: field.gqlType,
    isNonNull: field.isNonNull,
    isList: field.isList,
    ...(field.isList && field.listElemNonNull ? { listElemNonNull: true } : {}),
    ...(field.nestedList ? { nestedList: true } : {}),
    description: field.description,
    isScalar,
  };
}

function parseObjectType(def: ObjectTypeDefinitionNode, scalarNames: ReadonlySet<string>): ParsedType {
  const impl = parseInterfaceNames(def);
  return {
    name: def.name.value,
    kind: "object",
    fields: (def.fields ?? []).map((f) => {
      const meta = parseField(f);
      return withFieldMeta(meta, scalarNames.has(meta.gqlType));
    }),
    ...(impl.length > 0 ? { implements: impl } : {}),
    description: getDescription(def),
  };
}

function parseInputType(def: InputObjectTypeDefinitionNode, scalarNames: ReadonlySet<string>): ParsedType {
  const oneOf = parseDirectiveNames(def).includes("oneOf");
  return {
    name: def.name.value,
    kind: "input",
    fields: (def.fields ?? []).map((f) => {
      const meta = parseFieldFromInputValue(f);
      return withFieldMeta(meta, scalarNames.has(meta.gqlType));
    }),
    ...(oneOf ? { oneOf: true } : {}),
    description: getDescription(def),
  };
}

function parseInterfaceType(def: InterfaceTypeDefinitionNode, scalarNames: ReadonlySet<string>): ParsedType {
  const impl = parseInterfaceNames(def);
  return {
    name: def.name.value,
    kind: "interface",
    fields: (def.fields ?? []).map((f) => {
      const meta = parseField(f);
      return withFieldMeta(meta, scalarNames.has(meta.gqlType));
    }),
    ...(impl.length > 0 ? { implements: impl } : {}),
    description: getDescription(def),
  };
}

function parseEnumType(def: EnumTypeDefinitionNode): ParsedType {
  return {
    name: def.name.value,
    kind: "enum",
    fields: [],
    enumValues: (def.values ?? []).map((v) => v.name.value),
    description: getDescription(def),
  };
}

// ── 主解析函数 ──

/**
 * 解析 GraphQL schema 文本为结构化中间模型。
 * 内部使用 `graphql` 包的 `parse()` + 自定义 AST 遍历。
 * @param schemaText GraphQL schema 文本（SDL）
 * @throws Error 若 graphql 包未安装或 schemaText 不合法
 */
export async function parseGraphQLSchema(schemaText: string): Promise<ParsedSchema> {
  let graphql: typeof import("graphql");
  try {
    graphql = await import("graphql");
  } catch {
    throw new Error(
      'The "graphql" package is required for parseGraphQLSchema(). Install it: npm install graphql',
    );
  }

  const doc: DocumentNode = graphql.parse(schemaText);

  const operations: ParsedOperation[] = [];
  const types: ParsedType[] = [];
  const unions: string[] = [];
  const declaredScalars: string[] = [];
  const ROOT_TYPES = new Set(["Query", "Mutation", "Subscription"]);

  // v4.10.184: 先收集 ScalarTypeDefinition（声明标量参与 isScalar 判定与 extract 完整性校验）
  for (const def of doc.definitions) {
    if (def.kind === "ScalarTypeDefinition") {
      const name = (def as ScalarTypeDefinitionNode).name.value;
      if (!declaredScalars.includes(name)) declaredScalars.push(name);
    }
  }
  const effectiveScalarNames = new Set<string>([...KNOWN_SCALAR_NAMES, ...declaredScalars]);

  for (const def of doc.definitions) {
    switch (def.kind) {
      case "ObjectTypeDefinition": {
        const objDef = def as ObjectTypeDefinitionNode;
        const name = objDef.name.value;

        if (ROOT_TYPES.has(name)) {
          // Query / Mutation → 提取为操作
          const kind = name === "Mutation" ? "mutation" : "query";
          for (const field of objDef.fields ?? []) {
            const { namedType, isNonNull, isList, listElemNonNull, nestedList } = stripWrapper(field.type);
            operations.push({
              name: field.name.value,
              kind,
              args: (field.arguments ?? []).map(parseArg),
              returnType: namedType,
              returnIsList: isList,
              returnIsNonNull: isNonNull,
              returnListElemNonNull: listElemNonNull,
              ...(nestedList ? { nestedList: true as const } : {}),
              description: getDescription(field),
            });
          }
        } else {
          types.push(parseObjectType(objDef, effectiveScalarNames));
        }
        break;
      }
      case "InputObjectTypeDefinition": {
        types.push(parseInputType(def as InputObjectTypeDefinitionNode, effectiveScalarNames));
        break;
      }
      case "InterfaceTypeDefinition": {
        types.push(parseInterfaceType(def as InterfaceTypeDefinitionNode, effectiveScalarNames));
        break;
      }
      case "EnumTypeDefinition": {
        types.push(parseEnumType(def as EnumTypeDefinitionNode));
        break;
      }
      case "UnionTypeDefinition": {
        unions.push((def as UnionTypeDefinitionNode).name.value);
        break;
      }
      case "ScalarTypeDefinition": {
        // 已在首遍收集进 declaredScalars
        break;
      }
      // DirectiveDefinition 等暂不处理
    }
  }

  return {
    operations,
    types,
    ...(unions.length > 0 ? { unions } : {}),
    ...(declaredScalars.length > 0 ? { scalars: declaredScalars } : {}),
    source: schemaText,
  };
}