// V4.9.20: QueryBuilder 基类 + 谓词编译实现。
// codegen 为每个 Entity 生成继承 QueryBuilderBase 的子类（如 MerchantUserInfoQueryBuilder）。

import { DomainClientError } from "./domain-client-error";
import type { Transport, TkwfCallOptions } from "./transport";
import { PagedResponse, AggregateResponse, AggregateFieldsBuilder, GroupBuilder, GraphQLRawLiteral, ENUM_META_TYPE } from "./query-builder-types";
import type { PredicateNode, SortNode, StringFieldOperators, NumberFieldOperators, DecimalFieldOperators, DateFieldOperators, BooleanFieldOperators, EnumFieldOperators } from "./query-builder-types";
import { GRAPHQL_DECIMAL_LITERAL_PATTERN } from "./decimal-pattern";
import { DEFAULT_SCALAR_WIRES } from "./codegen/scalar-registry";

export { ENUM_META_TYPE };
export { GRAPHQL_DECIMAL_LITERAL_PATTERN } from "./decimal-pattern";

// ── 操作符工厂（v1.0.5 从 codegen 产物迁移至 SDK） ──

export function dummyAsc(this: SortNode): SortNode { return { field: this.field, isDesc: false, asc: this.asc, desc: this.desc }; }
export function dummyDesc(this: SortNode): SortNode { return { field: this.field, isDesc: true, asc: this.asc, desc: this.desc }; }

const GRAPHQL_ENUM_NAME_PATTERN = /^[_A-Za-z][_0-9A-Za-z]*$/;

function literalText(value: unknown): string {
  try {
    const text = JSON.stringify(value);
    return text === undefined ? String(value) : text;
  } catch {
    return String(value);
  }
}

function invalidDecimalLiteralError(field: string, operator: string, value: unknown, index?: number): DomainClientError {
  const position = index === undefined ? `${field}.${operator}` : `${field}.${operator}[${index}]`;
  return new DomainClientError(
    `QueryBuilder: invalid GraphQL decimal literal ${literalText(value)} for '${position}' (must match GraphQL decimal number syntax).`,
    "INVALID_ARGUMENT",
  );
}

/** v4.10.180: 构造期校验并包装 decimal 原始字面量（GraphQL 数字字面量语法，不加引号）。 */
function wrapDecimalLiteral(field: string, operator: string, value: unknown, index?: number): GraphQLRawLiteral {
  if (typeof value !== "string" || !GRAPHQL_DECIMAL_LITERAL_PATTERN.test(value)) {
    throw invalidDecimalLiteralError(field, operator, value, index);
  }
  return new GraphQLRawLiteral("decimal", value);
}

function invalidEnumLiteralError(field: string, operator: string, value: unknown, index?: number): DomainClientError {
  const position = index === undefined ? `${field}.${operator}` : `${field}.${operator}[${index}]`;
  return new DomainClientError(
    `QueryBuilder: invalid GraphQL enum literal ${JSON.stringify(value)} for '${position}' (must match GraphQL Name ${GRAPHQL_ENUM_NAME_PATTERN}).`,
    "INVALID_ARGUMENT",
  );
}

/** v4.10.179: 构造期校验并包装枚举原始字面量（在 where 回调构造谓词阶段即 fail-loud）。 */
function wrapEnumLiteral(field: string, operator: string, value: unknown, index?: number): GraphQLRawLiteral {
  if (typeof value !== "string" || !GRAPHQL_ENUM_NAME_PATTERN.test(value)) {
    throw invalidEnumLiteralError(field, operator, value, index);
  }
  return new GraphQLRawLiteral("enum", value);
}

/** v4.10.179: 编译阶段二次校验并输出无引号 GraphQL 原始字面量（enum/decimal；未知 kind 硬失败）。 */
function formatRawLiteral(literal: GraphQLRawLiteral): string {
  const { kind, value } = literal;
  if (kind === "enum") {
    if (typeof value !== "string" || !GRAPHQL_ENUM_NAME_PATTERN.test(value)) {
      throw new DomainClientError(
        `QueryBuilder: invalid GraphQL enum literal ${JSON.stringify(value)} (must match GraphQL Name ${GRAPHQL_ENUM_NAME_PATTERN}).`,
        "INVALID_ARGUMENT",
      );
    }
    return value;
  }
  if (kind === "decimal") {
    if (typeof value !== "string" || !GRAPHQL_DECIMAL_LITERAL_PATTERN.test(value)) {
      throw new DomainClientError(
        `QueryBuilder: invalid GraphQL decimal literal ${literalText(value)} (must match GraphQL decimal number syntax).`,
        "INVALID_ARGUMENT",
      );
    }
    return value;
  }
  throw new DomainClientError(
    `QueryBuilder: unsupported GraphQLRawLiteral kind ${JSON.stringify(kind)} (expected "enum" or "decimal").`,
    "INVALID_ARGUMENT",
  );
}

export function createOperators<TFields>(field: string, gqlType: string, proxy: TFields): any {
  if (gqlType === ENUM_META_TYPE) {
    return createEnumOps(field, proxy);
  }
  // v4.10.184: 由单源标量注册表的 wire 派生分派（与 extract 的 operatorFamily 同源；不再手写标量名单）。
  switch (DEFAULT_SCALAR_WIRES[gqlType]) {
    case "number":
    case "bigint":
      return createNumberOps(field, proxy);
    case "decimal":
      return createDecimalOps(field, proxy);
    case "date-time":
    case "date":
      return createDateOps(field, proxy);
    case "boolean":
      return createBooleanOps(field, proxy);
    default:
      return createStringOps(field, proxy);
  }
}

/**
 * v4.10.179: 枚举字段操作符（eq/neq/in/nin 包装 GraphQLRawLiteral；校验发生在谓词构造时）。
 * 有意破坏性：不含字符串专属操作符（contains/startsWith/endsWith/ncontains/nstartsWith/nendsWith）。
 */
export function createEnumOps<TFields>(field: string, proxy: TFields): EnumFieldOperators<TFields> {
  const single = (operator: string, value: string): LeafNode<TFields> =>
    new LeafNode<TFields>(field, operator, wrapEnumLiteral(field, operator, value), proxy);
  const list = (operator: string, values: string[]): LeafNode<TFields> => {
    if (!Array.isArray(values)) {
      throw new DomainClientError(
        `QueryBuilder: invalid GraphQL enum literal list for '${field}.${operator}' (expected string array).`,
        "INVALID_ARGUMENT",
      );
    }
    return new LeafNode<TFields>(
      field,
      operator,
      values.map((value, index) => wrapEnumLiteral(field, operator, value, index)),
      proxy,
    );
  };
  return {
    eq: (v: string) => single("eq", v),
    neq: (v: string) => single("neq", v),
    in: (v: string[]) => list("in", v),
    nin: (v: string[]) => list("nin", v),
    isNull: () => new LeafNode<TFields>(field, "eq", null, proxy),
    isNotNull: () => new LeafNode<TFields>(field, "neq", null, proxy),
  };
}

export function createStringOps<TFields>(field: string, proxy: TFields): StringFieldOperators<TFields> {
  return {
    eq: (v: string) => new LeafNode<TFields>(field, "eq", v, proxy),
    neq: (v: string) => new LeafNode<TFields>(field, "neq", v, proxy),
    contains: (v: string) => new LeafNode<TFields>(field, "contains", v, proxy),
    startsWith: (v: string) => new LeafNode<TFields>(field, "startsWith", v, proxy),
    endsWith: (v: string) => new LeafNode<TFields>(field, "endsWith", v, proxy),
    in: (v: string[]) => new LeafNode<TFields>(field, "in", v, proxy),
    nin: (v: string[]) => new LeafNode<TFields>(field, "nin", v, proxy),
    // v1.0.7: 空值操作符
    isNull: () => new LeafNode<TFields>(field, "eq", null, proxy),
    isNotNull: () => new LeafNode<TFields>(field, "neq", null, proxy),
    // v1.0.7: 字符串取反
    ncontains: (v: string) => new LeafNode<TFields>(field, "ncontains", v, proxy),
    nstartsWith: (v: string) => new LeafNode<TFields>(field, "nstartsWith", v, proxy),
    nendsWith: (v: string) => new LeafNode<TFields>(field, "nendsWith", v, proxy),
  };
}

export function createNumberOps<TFields>(field: string, proxy: TFields): NumberFieldOperators<TFields> {
  return {
    eq: (v: number) => new LeafNode<TFields>(field, "eq", v, proxy),
    neq: (v: number) => new LeafNode<TFields>(field, "neq", v, proxy),
    gt: (v: number) => new LeafNode<TFields>(field, "gt", v, proxy),
    gte: (v: number) => new LeafNode<TFields>(field, "gte", v, proxy),
    lt: (v: number) => new LeafNode<TFields>(field, "lt", v, proxy),
    lte: (v: number) => new LeafNode<TFields>(field, "lte", v, proxy),
    in: (v: number[]) => new LeafNode<TFields>(field, "in", v, proxy),
    nin: (v: number[]) => new LeafNode<TFields>(field, "nin", v, proxy),
    // v1.0.7: 空值操作符
    isNull: () => new LeafNode<TFields>(field, "eq", null, proxy),
    isNotNull: () => new LeafNode<TFields>(field, "neq", null, proxy),
  };
}

/**
 * v4.10.180 (ADR162): Decimal 字段操作符（入参十进制字符串）。
 * 构造期校验 GraphQL 数字字面量并包装 GraphQLRawLiteral("decimal", value)，
 * 输出无引号 token；in/nin 非数组或逐项非法 → DomainClientError INVALID_ARGUMENT。
 */
export function createDecimalOps<TFields>(field: string, proxy: TFields): DecimalFieldOperators<TFields> {
  const single = (operator: string, value: string): LeafNode<TFields> =>
    new LeafNode<TFields>(field, operator, wrapDecimalLiteral(field, operator, value), proxy);
  const list = (operator: string, values: string[]): LeafNode<TFields> => {
    if (!Array.isArray(values)) {
      throw new DomainClientError(
        `QueryBuilder: invalid GraphQL decimal literal list for '${field}.${operator}' (expected string array).`,
        "INVALID_ARGUMENT",
      );
    }
    return new LeafNode<TFields>(
      field,
      operator,
      values.map((value, index) => wrapDecimalLiteral(field, operator, value, index)),
      proxy,
    );
  };
  return {
    eq: (v: string) => single("eq", v),
    neq: (v: string) => single("neq", v),
    gt: (v: string) => single("gt", v),
    gte: (v: string) => single("gte", v),
    lt: (v: string) => single("lt", v),
    lte: (v: string) => single("lte", v),
    in: (v: string[]) => list("in", v),
    nin: (v: string[]) => list("nin", v),
    isNull: () => new LeafNode<TFields>(field, "eq", null, proxy),
    isNotNull: () => new LeafNode<TFields>(field, "neq", null, proxy),
  };
}

export function createDateOps<TFields>(field: string, proxy: TFields): DateFieldOperators<TFields> {
  return {
    eq: (v: string) => new LeafNode<TFields>(field, "eq", v, proxy),
    neq: (v: string) => new LeafNode<TFields>(field, "neq", v, proxy),
    gt: (v: string) => new LeafNode<TFields>(field, "gt", v, proxy),
    gte: (v: string) => new LeafNode<TFields>(field, "gte", v, proxy),
    lt: (v: string) => new LeafNode<TFields>(field, "lt", v, proxy),
    lte: (v: string) => new LeafNode<TFields>(field, "lte", v, proxy),
    // v1.0.7: 空值操作符
    isNull: () => new LeafNode<TFields>(field, "eq", null, proxy),
    isNotNull: () => new LeafNode<TFields>(field, "neq", null, proxy),
  };
}

export function createBooleanOps<TFields>(field: string, proxy: TFields): BooleanFieldOperators<TFields> {
  return {
    eq: (v: boolean) => new LeafNode<TFields>(field, "eq", v, proxy),
    neq: (v: boolean) => new LeafNode<TFields>(field, "neq", v, proxy),
    isTrue: () => new LeafNode<TFields>(field, "eq", true, proxy),
    isFalse: () => new LeafNode<TFields>(field, "eq", false, proxy),
  };
}

// ── 工具函数 ──

// ── QueryBuilder 注册表 ──

/**
 * QueryBuilder 工厂类型：根据 transport/field/sessionKey 创建实体专属 QueryBuilder。
 * codegen 生成的 domain-client.g.ts 通过 registerQueryBuilder 注册各实体工厂。
 * V1.0.12：尾参增可选 bearerToken（JWT 会话透传，M6）——少参工厂仍可赋值（TS 函数型参数逆变），向后兼容。
 */
export type QueryBuilderFactory<TEntity = any, TFields = any, TOrderBy = any, TSelect = any> =
  (transport: Transport, field: string, sessionKey?: string, bearerToken?: string) => QueryBuilderBase<TEntity, TFields, TOrderBy, TSelect>;

interface QueryBuilderRegistryEntry {
  factory: QueryBuilderFactory;
  resolverField?: string;
}

const queryBuilderRegistry = new Map<string, QueryBuilderRegistryEntry>();

/**
 * V4.9.20: 注册实体 QueryBuilder 工厂（由 codegen 在 domain-client.g.ts 调用）。
 * v4.10.169 (S1 审核 MAJOR-1): 第三参 resolverField 来自 IR（Query 连接字段权威名）；
 * 未提供时 createQueryBuilder 必须由调用方显式传 resolverField，不再回落 camelCase 启发式。
 */
export function registerQueryBuilder(entityName: string, factory: QueryBuilderFactory, resolverField?: string): void {
  if (!entityName || !entityName.trim()) {
    throw new Error("[QueryBuilder] registerQueryBuilder entityName must be non-empty.");
  }
  if (resolverField !== undefined && (typeof resolverField !== "string" || !resolverField.trim())) {
    throw new Error(`[QueryBuilder] registerQueryBuilder('${entityName}') resolverField must be a non-empty string when provided.`);
  }
  if (queryBuilderRegistry.has(entityName)) {
    console.warn(`[QueryBuilder] Duplicate registration for entity '${entityName}'. The previous factory will be overwritten.`);
  }
  queryBuilderRegistry.set(entityName, { factory, resolverField });
}

/** 获取已注册的 QueryBuilder 工厂。 */
export function getQueryBuilderFactory(entityName: string): QueryBuilderFactory | undefined {
  return queryBuilderRegistry.get(entityName)?.factory;
}

/** 创建实体 QueryBuilder（resolverField 显式传入或来自 codegen 注册元数据；禁止启发式推导）。 */
export function createQueryBuilder<TEntity = any>(
  entityName: string,
  transport: Transport,
  sessionKey?: string,
  resolverField?: string,
  /** V1.0.12: JWT 会话 Bearer 凭据（M6）。 */
  bearerToken?: string,
): QueryBuilderBase<TEntity, any, any, any> {
  const entry = queryBuilderRegistry.get(entityName);
  if (!entry) {
    throw new Error(`No QueryBuilder registered for entity: '${entityName}'. Run codegen first.`);
  }
  const field = resolverField ?? entry.resolverField;
  if (!field) {
    throw new Error(
      `No resolverField for entity: '${entityName}'. Pass resolverField explicitly or regenerate codegen (registerQueryBuilder(entity, factory, resolverField)).`,
    );
  }
  return entry.factory(transport, field, sessionKey, bearerToken) as QueryBuilderBase<TEntity, any, any, any>;
}

/** 重置注册表（仅测试使用）。 */
export function resetQueryBuilderRegistry(): void {
  queryBuilderRegistry.clear();
}

// ── 谓词编译实现 ──

export class LeafNode<TFields> implements PredicateNode<TFields> {
  private _field: string;
  private _operator: string;
  private _value: unknown;
  private _fieldsProxy: TFields;

  constructor(field: string, operator: string, value: unknown, fieldsProxy: TFields) {
    this._field = field;
    this._operator = operator;
    this._value = value;
    this._fieldsProxy = fieldsProxy;
  }

  toFilter(): object {
    return { [this._field]: { [this._operator]: this._value } };
  }

  and(other: PredicateNode<TFields> | ((fields: TFields) => PredicateNode<TFields>)): PredicateNode<TFields> {
    const otherNode = typeof other === "function" ? other(this._fieldsProxy) : other;
    return new CompoundNode<TFields>("and", [this, otherNode]);
  }

  or(other: PredicateNode<TFields> | ((fields: TFields) => PredicateNode<TFields>)): PredicateNode<TFields> {
    const otherNode = typeof other === "function" ? other(this._fieldsProxy) : other;
    return new CompoundNode<TFields>("or", [this, otherNode]);
  }
}

export class CompoundNode<TFields> implements PredicateNode<TFields> {
  private _combinator: "and" | "or";
  private _children: PredicateNode<TFields>[];

  constructor(combinator: "and" | "or", children: PredicateNode<TFields>[]) {
    this._combinator = combinator;
    this._children = children;
  }

  toFilter(): object {
    return { [this._combinator]: this._children.map(c => c.toFilter()) };
  }

  and(other: PredicateNode<TFields> | ((fields: TFields) => PredicateNode<TFields>)): PredicateNode<TFields> {
    const otherNode = typeof other === "function" ? other(this.requireFieldsProxy()) : other;
    return new CompoundNode<TFields>("and", [...this._children, otherNode]);
  }

  or(other: PredicateNode<TFields> | ((fields: TFields) => PredicateNode<TFields>)): PredicateNode<TFields> {
    const otherNode = typeof other === "function" ? other(this.requireFieldsProxy()) : other;
    return new CompoundNode<TFields>("or", [...this._children, otherNode]);
  }

  private requireFieldsProxy(): TFields {
    if (this._children.length === 0) {
      throw new Error("Cannot chain and/or on an empty compound predicate node.");
    }
    const first = this._children[0];
    if (first instanceof LeafNode || first instanceof CompoundNode) {
      return (first as any)._fieldsProxy as TFields;
    }
    throw new Error("Cannot extract fields proxy from compound predicate node.");
  }
}

// ── QueryBuilder 基类 ──

/**
 * QueryBuilder 基类，抽象链式查询构建器的全部通用逻辑。
 *
 * @template TEntity          - 查询目标实体类型（数据接口，如 MerchantUserInfo）
 * @template TFields          - 字段代理类型（如 MerchantUserInfoFields，每个属性返回操作符）
 * @template TOrderByFields   - 排序字段代理类型（如 MerchantUserInfoOrderByFields）
 * @template TSelectFields    - 字段选择类型（如 MerchantUserInfoSelectFields）
 */
export abstract class QueryBuilderBase<
  TEntity,
  TFields,
  TOrderByFields,
  TSelectFields,
> {
  protected _filters: object[] = [];
  protected _sorts: { field: string; desc: boolean }[] = [];
  protected _fields: string[] = [];
  protected _page = 1;
  protected _pageSize = 100;
  protected _afterCursor?: string;
  protected _latestCursor?: string;
  protected _cursorCache = new Map<number, string>();
  // v1.0.7: 聚合模式
  protected _aggregateMode = false;
  protected _aggregateFields?: AggregateFieldsBuilder<TFields>;

  constructor(
    protected transport: Transport,
    protected resolverField: string,
    protected _sessionKey?: string,
    /** V1.0.12: JWT 会话 Bearer 凭据（与 sessionKey 同快照点，M6）。 */
    protected _bearerToken?: string,
  ) {}

  // ── 过滤 ──

  where(predicate: (fields: TFields) => PredicateNode<TFields>): this {
    const node = predicate(this.createFieldsProxy());
    this._filters.push(node.toFilter());
    this.invalidateCursor();
    return this;
  }

  // ── 排序 ──

  orderBy(sort: (fields: TOrderByFields) => SortNode): this {
    const result = sort(this.createOrderByProxy());
    this._sorts = [{ field: result.field, desc: result.isDesc }];
    this.invalidateCursor();
    return this;
  }

  thenBy(sort: (fields: TOrderByFields) => SortNode): this {
    const result = sort(this.createOrderByProxy());
    this._sorts.push({ field: result.field, desc: result.isDesc });
    this.invalidateCursor();
    return this;
  }

  // ── 字段选择 ──

  select(fields: TSelectFields): this {
    this._fields = Object.keys(fields as Record<string, unknown>).filter(k => (fields as Record<string, unknown>)[k] === true);
    this.invalidateCursor();
    return this;
  }

  // ── 分页 ──

  page(page: number, pageSize = 20): this {
    const normalizedPage = Math.max(1, page);
    const normalizedPageSize = Math.min(Math.max(1, pageSize), 100);
    if (normalizedPage > 1) {
      const cursor = this._cursorCache.get(normalizedPage - 1);
      // v4.10.169 (ADR152 G18): 无前序游标 fail-loud（不再静默回退第一页）
      if (!cursor) {
        throw new DomainClientError(
          `page(${normalizedPage}) 缺少前序页游标：请按顺序调用 nextPage()/prevPage()，或改用 offset 分页（skip/take）随机跳页。`,
          "INVALID_ARGUMENT",
        );
      }
      this._afterCursor = cursor;
    } else {
      this._afterCursor = undefined;
    }
    this._page = normalizedPage;
    this._pageSize = normalizedPageSize;
    return this;
  }

  take(count: number): this {
    this._pageSize = Math.min(Math.max(1, count), 100);
    return this;
  }

  nextPage(pageSize?: number): this {
    const cursor = this._latestCursor;
    if (!cursor || cursor.length === 0) {
      throw new DomainClientError(
        "nextPage() 缺少上一页游标：请先成功执行当前页（toPageAsync）并确认 pageInfo.endCursor 非空；若已无下一页请勿调用 nextPage()。",
        "INVALID_ARGUMENT",
      );
    }
    this._page++;
    if (pageSize) this._pageSize = Math.min(Math.max(1, pageSize), 100);
    this._afterCursor = cursor;
    return this;
  }

  prevPage(pageSize?: number): this {
    if (this._page > 1) this._page--;
    if (pageSize) this._pageSize = Math.min(Math.max(1, pageSize), 100);
    this._afterCursor = this._page > 0 && this._cursorCache.has(this._page - 1)
      ? this._cursorCache.get(this._page - 1)
      : undefined;
    return this;
  }

  // ── 执行 ──

  async toListAsync(options?: TkwfCallOptions): Promise<TEntity[]> {
    const result = await this.executeAsync<{ nodes?: TEntity[] }>(options);
    if (result && !Array.isArray(result.nodes)) {
      throw new Error(`QueryBuilder: expected 'nodes' array in GraphQL response for '${this.resolverField}'.`);
    }
    return result?.nodes ?? [];
  }

  async toPageAsync(options?: TkwfCallOptions): Promise<PagedResponse<TEntity>> {
    const raw = await this.executeAsync<Partial<PagedResponse<TEntity>>>(options);
    if (!raw) {
      throw new Error(`QueryBuilder: GraphQL response missing resolver field '${this.resolverField}'.`);
    }
    const result = new PagedResponse<TEntity>();
    result.nodes = raw.nodes;
    result.totalCount = raw.totalCount ?? 0;
    result.pageInfo = raw.pageInfo;
    result.pageNumber = this._page;
    result.pageSize = this._pageSize;
    this.cacheCursor(result);
    return result;
  }

  // ── v1.0.7: 仅计数查询 ──

  /**
   * 仅获取记录数，不请求 nodes 字段。
   * 编译为 `query { resolver(first: 1, where: ...) { totalCount } }`。
   */
  async countAsync(options?: TkwfCallOptions): Promise<number> {
    const query = this.compileGraphQLCountMode();
    const raw = await this.transport.executeRawGraphQL<Record<string, { totalCount: number }>>(query, this._sessionKey, this._bearerToken, options);
    const result = raw?.[this.resolverField];
    if (result === undefined) {
      throw new Error(`QueryBuilder: GraphQL response missing resolver field '${this.resolverField}'. Available fields: ${raw ? Object.keys(raw).join(", ") : "none"}.`);
    }
    return result.totalCount ?? 0;
  }

  // ── v1.0.7: 条件分组 ──

  /**
   * 显式条件分组。默认 AND 分组，GroupBuilder 可链式调用 and()/or()。
   */
  whereGroup(builder: (g: GroupBuilder<TFields>) => void): this {
    const group = new GroupBuilder<TFields>();
    builder(group);
    const filter = group.build(this.createFieldsProxy());
    if (Object.keys(filter).length > 0) {
      this._filters.push(filter);
    }
    this.invalidateCursor();
    return this;
  }

  // ── v1.0.7: 查询克隆 ──

  /** 深拷贝查询构建状态，返回独立副本。修改副本不影响原查询。 */
  clone(): this {
    const cloned = Object.create(Object.getPrototypeOf(this)) as this;
    cloned.transport = this.transport;
    cloned.resolverField = this.resolverField;
    cloned._sessionKey = this._sessionKey;
    cloned._bearerToken = this._bearerToken;  // V1.0.12（Oracle 代码审核 M3）：克隆须继承 JWT 会话 Bearer 凭据
    cloned._filters = this._filters.map(f => ({ ...f }));
    cloned._sorts = this._sorts.map(s => ({ ...s }));
    cloned._fields = [...this._fields];
    cloned._page = this._page;
    cloned._pageSize = this._pageSize;
    cloned._afterCursor = this._afterCursor;
    cloned._latestCursor = this._latestCursor;
    cloned._cursorCache = new Map(this._cursorCache);
    cloned._aggregateMode = this._aggregateMode;
    // aggregate() 每次调用都新建 AggregateFieldsBuilder（替换引用），
    // 因此 clone 与原文指向同一 builder 实例不会导致交叉污染。
    // 若后续改为就地 mutate，需同步改为深拷贝。
    cloned._aggregateFields = this._aggregateFields;
    return cloned;
  }

  // ── v1.0.7: 动态排序 ──

  /**
   * 按字段名动态排序（运行时）。覆盖已有排序条件。
   * @param field - 字段名（通过 keyof TOrderByFields 编译期校验）
   * @param direction - ASC 或 DESC（默认 ASC）
   */
  orderByField<K extends keyof TOrderByFields>(field: K, direction: "ASC" | "DESC" = "ASC"): this {
    this._sorts = [{ field: String(field), desc: direction === "DESC" }];
    this.invalidateCursor();
    return this;
  }

  /**
   * 追加动态排序条件。
   * @param field - 字段名（通过 keyof TOrderByFields 编译期校验）
   * @param direction - ASC 或 DESC（默认 ASC）
   */
  thenByField<K extends keyof TOrderByFields>(field: K, direction: "ASC" | "DESC" = "ASC"): this {
    this._sorts.push({ field: String(field), desc: direction === "DESC" });
    this.invalidateCursor();
    return this;
  }

  // ── v1.0.7: 聚合查询 ──

  /**
   * 进入聚合模式，声明聚合字段。
   * @param builder - 聚合字段声明回调（sum/count/avg/min/max）
   */
  aggregate(builder: (a: AggregateFieldsBuilder<TFields>) => void): this {
    this._aggregateMode = true;
    this._aggregateFields = new AggregateFieldsBuilder<TFields>();
    builder(this._aggregateFields);
    this.invalidateCursor();
    return this;
  }

  /** 执行聚合查询，返回 AggregateResponse。必须在 aggregate() 之后调用。 */
  async toAggregateAsync(options?: TkwfCallOptions): Promise<AggregateResponse> {
    if (!this._aggregateMode || !this._aggregateFields) {
      throw new Error("QueryBuilder: aggregate() must be called before toAggregateAsync().");
    }
    const query = this.compileGraphQLAggregateMode();
    const raw = await this.transport.executeRawGraphQL<Record<string, AggregateResponse>>(query, this._sessionKey, this._bearerToken, options);
    const result = raw?.[`${this.resolverField}_aggregate`];
    if (result === undefined) {
      throw new Error(`QueryBuilder: GraphQL response missing aggregate resolver field '${this.resolverField}_aggregate'. Available fields: ${raw ? Object.keys(raw).join(", ") : "none"}.`);
    }
    const resp = new AggregateResponse();
    resp._count = result._count ?? 0;
    resp._sum = result._sum ?? undefined;
    resp._avg = result._avg ?? undefined;
    resp._min = result._min ?? undefined;
    resp._max = result._max ?? undefined;
    return resp;
  }

  // ── 内部方法 ──

  protected async executeAsync<T>(options?: TkwfCallOptions): Promise<T> {
    const query = this.compileGraphQL();
    const raw = await this.transport.executeRawGraphQL<Record<string, T>>(query, this._sessionKey, this._bearerToken, options);
    const result = raw?.[this.resolverField];
    if (result === undefined) {
      throw new Error(`QueryBuilder: GraphQL response missing resolver field '${this.resolverField}'. Available fields: ${raw ? Object.keys(raw).join(", ") : "none"}.`);
    }
    return result as T;
  }

  protected cacheCursor(result: PagedResponse<TEntity>): void {
    const endCursor = result.pageInfo?.endCursor;
    if (endCursor && endCursor.length > 0) {
      this._cursorCache.set(this._page, endCursor);
      this._latestCursor = endCursor;
      for (const key of this._cursorCache.keys()) {
        if (key > this._page) this._cursorCache.delete(key);
      }
    } else {
      // 响应缺/空 endCursor：不缓存，且清除前进游标，令 nextPage() fail-loud。
      this._cursorCache.delete(this._page);
      this._latestCursor = undefined;
    }
  }

  protected invalidateCursor(): void {
    this._cursorCache.clear();
    this._afterCursor = undefined;
    this._latestCursor = undefined;
  }

  // ── GraphQL 编译器辅助方法（基类默认实现，子类可覆写） ──

  protected buildWhereClause(): string {
    if (this._filters.length === 0) return "";
    const conditions = this._filters.map(f => QueryBuilderBase.toHCWhereCondition(f));
    return this._filters.length === 1
      ? ` where: ${conditions[0]}`
      : ` where: { and: [${conditions.join(", ")}] }`;
  }

  protected buildOrderClause(): string {
    if (this._sorts.length === 0) return "";
    const entries = this._sorts.map(s => `${s.field}: ${s.desc ? "DESC" : "ASC"}`);
    return ` order: { ${entries.join(" ")} }`;
  }

  /** 将 filter 对象序列化为 HC where 的 GraphQL 片段。 */
  protected static toHCWhereCondition(condition: object): string {
    const parts: string[] = [];
    for (const [key, value] of Object.entries(condition)) {
      if (value === undefined) continue;
      // v4.10.179: 原始字面量必须先于嵌套 where 对象分支识别（enum 值不加引号）。
      if (value instanceof GraphQLRawLiteral) {
        parts.push(`${key}: ${QueryBuilderBase.formatScalar(value)}`);
      } else if (value !== null && typeof value === "object" && !Array.isArray(value)) {
        parts.push(`${key}: ${QueryBuilderBase.toHCWhereCondition(value as object)}`);
      } else if (Array.isArray(value)) {
        const items = value.map(v =>
          v instanceof GraphQLRawLiteral
            ? QueryBuilderBase.formatScalar(v)
            : v !== null && typeof v === "object"
              ? QueryBuilderBase.toHCWhereCondition(v as object)
              : QueryBuilderBase.formatScalar(v),
        );
        parts.push(`${key}: [${items.join(", ")}]`);
      } else {
        parts.push(`${key}: ${QueryBuilderBase.formatScalar(value)}`);
      }
    }
    return `{ ${parts.join(", ")} }`;
  }

  protected static formatScalar(value: unknown): string {
    if (value instanceof GraphQLRawLiteral) {
      return formatRawLiteral(value);
    }
    if (value === null || value === undefined) return "null";
    if (typeof value === "string") return JSON.stringify(value);
    if (typeof value === "boolean") return value ? "true" : "false";
    if (typeof value === "number") {
      if (!isFinite(value)) {
        throw new Error(`QueryBuilder: unsupported filter value ${value}. NaN, Infinity, and -0 are not valid GraphQL values.`);
      }
      return String(value);
    }
    if (typeof value === "symbol") {
      throw new Error(`QueryBuilder: unsupported filter value type Symbol.`);
    }
    if (typeof value === "bigint") {
      throw new Error(`QueryBuilder: unsupported filter value type BigInt.`);
    }
    return String(value);
  }

  // ── GraphQL 编译器（基类默认实现，子类可选择性覆写） ──

  /** 默认分页查询编译。 */
  protected compileGraphQL(): string {
    const fields = this._fields.length > 0
      ? this._fields.join(" ")
      : this.defaultFields().join(" ");
    const whereClause = this.buildWhereClause();
    const orderClause = this.buildOrderClause();
    const afterClause = this._afterCursor ? `, after: "${this._afterCursor}"` : "";
    // v4.10.169 (ADR152 G18): 首页起即请求 pageInfo，保证 nextPage() 始终有权威游标。
    return `query { ${this.resolverField}(first: ${this._pageSize}${afterClause}${whereClause}${orderClause}) { totalCount nodes { ${fields} } pageInfo { endCursor hasNextPage } } }`;
  }

  // ── v1.0.7: 仅计数模式编译 ──

  /** 编译仅计数查询（不请求 nodes/pageInfo）。 */
  protected compileGraphQLCountMode(): string {
    const whereClause = this.buildWhereClause();
    return `query { ${this.resolverField}(first: 1${whereClause}) { totalCount } }`;
  }

  // ── v1.0.7: 聚合模式编译 ──

  /** 编译聚合查询。聚合 resolver 通常无分页参数，故不传 first。 */
  protected compileGraphQLAggregateMode(): string {
    const whereClause = this.buildWhereClause();
    const aggFields = this._aggregateFields;
    if (!aggFields) {
      throw new Error("QueryBuilder: aggregate() must be called before compiling aggregate query.");
    }
    const parts: string[] = [];
    if (aggFields.hasCount) parts.push("_count");
    if (aggFields.sumFields.length > 0) parts.push(`_sum { ${aggFields.sumFields.join(" ")} }`);
    if (aggFields.avgFields.length > 0) parts.push(`_avg { ${aggFields.avgFields.join(" ")} }`);
    if (aggFields.minFields.length > 0) parts.push(`_min { ${aggFields.minFields.join(" ")} }`);
    if (aggFields.maxFields.length > 0) parts.push(`_max { ${aggFields.maxFields.join(" ")} }`);
    const args = whereClause ? whereClause.trimStart() : "";
    return args
      ? `query { ${this.resolverField}_aggregate(${args}) { ${parts.join(" ")} } }`
      : `query { ${this.resolverField}_aggregate { ${parts.join(" ")} } }`;
  }

  protected createOrderByProxy(): TOrderByFields {
    return new Proxy({} as TOrderByFields, {
      get: (_t: any, prop: string | symbol) => {
        const field = typeof prop === "string" ? prop : "";
        const self: SortNode = { field, isDesc: false, asc: dummyAsc, desc: dummyDesc };
        return self;
      },
    });
  }

  /** v1.0.5: 元数据驱动的字段代理外壳（字段名 → gqlType 映射表）。 */
  protected createFieldsProxyFrom<T>(meta: Record<string, string>): T {
    const proxy = new Proxy({} as T, {
      get: (_t: any, prop: string | symbol) => {
        const fieldName = typeof prop === "string" ? prop : "";
        const gqlType = meta[fieldName];
        if (!gqlType) throw new Error(`Unknown field '${fieldName}'`);
        return createOperators(fieldName, gqlType, proxy);
      },
    });
    return proxy;
  }

  // ── 抽象成员（codegen 子类实现） ──

  protected abstract createFieldsProxy(): TFields;
  /** 未调用 select 时的默认字段列表（由子类实现，供 compileGraphQL 内部使用）。 */
  protected abstract defaultFields(): string[];
}