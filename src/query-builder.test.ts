// V4.9.20: QueryBuilder 单元测试
// 模拟 codegen 产物（MerchantUserInfoQueryBuilder），验证 SDK 核心能力。

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  QueryBuilderBase,
  registerQueryBuilder,
  createQueryBuilder,
  resetQueryBuilderRegistry,
  CompoundNode,
  LeafNode,
  createOperators,
  createStringOps,
  createEnumOps,
  createNumberOps,
  createDecimalOps,
  createDateOps,
  createBooleanOps,
  dummyAsc,
  dummyDesc,
  ENUM_META_TYPE,
} from "./query-builder";
import type {
  PredicateNode,
  StringFieldOperators,
  EnumFieldOperators,
  NumberFieldOperators,
  DecimalFieldOperators,
  DateFieldOperators,
  BooleanFieldOperators,
  SortNode,
  PagedResponse,
} from "./query-builder-types";
import { PagedResponse as PagedResponseClass, AggregateFieldsBuilder, GroupBuilder, GraphQLRawLiteral } from "./query-builder-types";
import { GraphQLTransport } from "./transport";
import type { Transport, TkwfCallOptions } from "./transport";
import { DomainClientError } from "./domain-client-error";
import { KNOWN_SCALARS } from "./codegen/scalar-registry";

// ── 模拟实体类型（codegen 应生成等价类型） ──

interface MockEntity {
  id: number;
  userName: string;
  status: string;
  amount: string;
  createTime: string;
  isDeleted: boolean;
}

// ── 模拟字段代理接口（codegen 应生成等价接口） ──

interface MockEntityFields {
  id: NumberFieldOperators<MockEntityFields>;
  userName: StringFieldOperators<MockEntityFields>;
  status: EnumFieldOperators<MockEntityFields>;
  amount: DecimalFieldOperators<MockEntityFields>;
  createTime: DateFieldOperators<MockEntityFields>;
  isDeleted: BooleanFieldOperators<MockEntityFields>;
}

interface MockEntityOrderByFields {
  id: SortNode;
  userName: SortNode;
  createTime: SortNode;
  amount: SortNode;
}

type MockEntitySelectFields = Partial<{
  id: true;
  userName: true;
  status: true;
  amount: true;
  createTime: true;
  isDeleted: true;
}>;

// ── 模拟 QueryBuilder 子类（codegen 应生成等价类） ──

class MockEntityQueryBuilder extends QueryBuilderBase<
  MockEntity,
  MockEntityFields,
  MockEntityOrderByFields,
  MockEntitySelectFields
> {
  protected defaultFields(): string[] {
    return ["id", "userName", "status", "amount", "createTime", "isDeleted"];
  }

  protected createFieldsProxy(): MockEntityFields {
    return this.createFieldsProxyFrom<MockEntityFields>({
      id: "Long", userName: "String", status: ENUM_META_TYPE,
      amount: "Decimal", createTime: "DateTime", isDeleted: "Boolean",
    });
  }
}

// 枚举/十进制原始字面量期望 helper（v4.10.179 / v4.10.180）
function enumLit(value: string): GraphQLRawLiteral {
  return new GraphQLRawLiteral("enum", value);
}

function decimalLit(value: string): GraphQLRawLiteral {
  return new GraphQLRawLiteral("decimal", value);
}

// ── Mock QueryBuilder 已在 beforeEach 中注册（配合 resetQueryBuilderRegistry 隔离测试） ──

// ── 测试辅助 ──

function createMockTransport(): Transport {
  return {
    execute: vi.fn(),
    executeRawGraphQL: vi.fn(),
  };
}

function mockFetchResponse(data: unknown) {
  return vi.mocked(fetch).mockResolvedValueOnce({
    ok: true,
    status: 200,
    text: () => Promise.resolve(JSON.stringify({ data })),
    json: () => Promise.resolve({ data }),
  } as Response);
}

// ── 测试用例 ──

describe("QueryBuilder", () => {
  beforeEach(() => {
    vi.spyOn(globalThis, "fetch").mockImplementation(
      () => Promise.resolve(new Response()),
    );
    resetQueryBuilderRegistry(); // 每次测试前重置注册表，隔离测试污染
    // 重新注册 MockEntity（V1.0.12：转发第 4 参 bearerToken——codegen 工厂须同步更新以支持 JWT 会话透传）
    // v4.10.169 S1 审核 MAJOR-1：第三参 resolverField 来自 IR（不再由 deriveResolverField 启发式推导）
    registerQueryBuilder("MockEntity", (transport, field, sessionKey, bearerToken) =>
      new MockEntityQueryBuilder(transport, field, sessionKey, bearerToken), "mockEntity");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ── 过滤 ──

  it("T1: single field eq filter", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.userName.eq("admin"));
    expect(qb["_filters"]).toEqual([{ userName: { eq: "admin" } }]);
  });

  it("T2: multiple where calls → AND", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.status.eq("Active")).where(x => x.amount.gt("100"));
    expect(qb["_filters"]).toEqual([
      { status: { eq: enumLit("Active") } },
      { amount: { gt: decimalLit("100") } },
    ]);
  });

  it("T3: single where with .and() → single compound AND", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.userName.eq("admin").and(x => x.status.eq("Active")));
    expect(qb["_filters"]).toEqual([
      { and: [{ userName: { eq: "admin" } }, { status: { eq: enumLit("Active") } }] },
    ]);
  });

  it("T4: OR branch", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.status.eq("Active").or(x => x.status.eq("Pending")));
    expect(qb["_filters"]).toEqual([
      { or: [{ status: { eq: enumLit("Active") } }, { status: { eq: enumLit("Pending") } }] },
    ]);
  });

  it("T5: string operators", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.userName.contains("admin"));
    expect(qb["_filters"]).toEqual([{ userName: { contains: "admin" } }]);
    // 第二个 where 追加到新 builder
    const qb2 = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb2.where(x => x.userName.startsWith("a"));
    expect(qb2["_filters"]).toEqual([{ userName: { startsWith: "a" } }]);
    const qb3 = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb3.where(x => x.userName.endsWith("z"));
    expect(qb3["_filters"]).toEqual([{ userName: { endsWith: "z" } }]);
  });

  it("T6: decimal operators (string inputs + raw literals)", () => {
    let qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.amount.gt("100"));
    expect(qb["_filters"]).toEqual([{ amount: { gt: decimalLit("100") } }]);
    qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.amount.gte("200.50"));
    expect(qb["_filters"]).toEqual([{ amount: { gte: decimalLit("200.50") } }]);
    qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.amount.lt("-1e3"));
    expect(qb["_filters"]).toEqual([{ amount: { lt: decimalLit("-1e3") } }]);
    qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.amount.lte("400"));
    expect(qb["_filters"]).toEqual([{ amount: { lte: decimalLit("400") } }]);
    qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.amount.in(["1", "2.5"]).or(x.amount.nin(["3"])));
    const compiled = qb["compileGraphQL"]();
    expect(compiled).toContain("amount: { in: [1, 2.5] }");
    expect(compiled).toContain("amount: { nin: [3] }");
  });

  it("T6a: createDecimalOps validates values/lists and rejects non-strings at construction", () => {
    const ops = createDecimalOps<MockEntityFields>("amount", {} as MockEntityFields);
    const capture = (fn: () => unknown): unknown => {
      try {
        fn();
        return null;
      } catch (e) {
        return e;
      }
    };
    for (const bad of ["", ".5", "12.", "+1", "01", "1.2abc", 100, null, undefined]) {
      const err = capture(() => ops.gt(bad as never));
      expect(err).toBeInstanceOf(DomainClientError);
      expect((err as DomainClientError).code).toBe("INVALID_ARGUMENT");
      expect((err as Error).message).toContain("invalid GraphQL decimal literal");
    }
    for (const badList of ["100", [1], ["1", "12."]] as unknown[]) {
      const err = capture(() => ops.in(badList as never));
      expect(err).toBeInstanceOf(DomainClientError);
      expect((err as DomainClientError).code).toBe("INVALID_ARGUMENT");
    }
    expect(QueryBuilderBase["toHCWhereCondition"](ops.lte("0").toFilter())).toBe(
      "{ amount: { lte: 0 } }",
    );
    for (const good of ["0", "-0", "123.45", "-1.5e+3"]) {
      expect(capture(() => ops.eq(good))).toBeNull();
    }
  });

  it("T6b: number operators keep numeric values (Long)", () => {
    let qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.id.gt(100));
    expect(qb["_filters"]).toEqual([{ id: { gt: 100 } }]);
    qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.id.in([1, 2]));
    expect(qb["_filters"]).toEqual([{ id: { in: [1, 2] } }]);
  });

  it("T7: boolean isFalse (≈ !x.isDeleted)", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.isDeleted.isFalse());
    expect(qb["_filters"]).toEqual([{ isDeleted: { eq: false } }]);
  });

  // ── 排序 ──

  it("T8: single field orderBy desc", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.orderBy(x => x.createTime.desc());
    expect(qb["_sorts"]).toEqual([{ field: "createTime", desc: true }]);
  });

  it("T9: multi-field sort with thenBy", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.orderBy(x => x.status.asc()).thenBy(x => x.createTime.desc());
    expect(qb["_sorts"]).toEqual([
      { field: "status", desc: false },
      { field: "createTime", desc: true },
    ]);
  });

  // ── 字段选择 ──

  it("T10: object-style select", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.select({ id: true, userName: true });
    expect(qb["_fields"]).toEqual(["id", "userName"]);
  });

  it("T11: default fields when no select", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    expect(qb["_fields"]).toEqual([]);
    // 编译时使用 defaultFields()
    expect(qb["defaultFields"]()).toEqual([
      "id", "userName", "status", "amount", "createTime", "isDeleted",
    ]);
  });

  // ── 分页 ──

  it("T12: page parameters (cursor cached for previous page)", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb["_cursorCache"].set(1, "cursor_1");
    qb.page(2, 30);
    expect(qb["_page"]).toBe(2);
    expect(qb["_pageSize"]).toBe(30);
    expect(qb["_afterCursor"]).toBe("cursor_1");
  });

  it("T12b: page(n>1) without previous cursor fails loud (G18)", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    expect(() => qb.page(2, 30)).toThrow(expect.objectContaining({ code: "INVALID_ARGUMENT" }));
  });

  it("T13: take limits", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.take(50);
    expect(qb["_pageSize"]).toBe(50);
  });

  // ── GraphQL 编译 ──

  it("T14: full chain compiles correct GraphQL", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.status.eq("Active"));
    qb.orderBy(x => x.createTime.desc());
    qb.select({ id: true, userName: true });
    qb.page(1, 20);
    const query = qb["compileGraphQL"]();
    expect(query).toContain("mockEntity(first: 20");
    expect(query).toContain("where: { status: { eq: Active } }");
    expect(query).toContain("order: { createTime: DESC }");
    expect(query).toContain("nodes { id userName }");
  });

  it("T15: executeRawGraphQL is called on execute", async () => {
    const transport = createMockTransport();
    const qb = createQueryBuilder<MockEntity>("MockEntity", transport, "sk_test");
    qb.where(x => x.status.eq("Active"));
    qb.select({ id: true });

    vi.mocked(transport.executeRawGraphQL).mockResolvedValue({
      mockEntity: { totalCount: 1, nodes: [{ id: 1, userName: "admin" }] },
    } as any);

    const result = await qb.toListAsync();
    expect(transport.executeRawGraphQL).toHaveBeenCalledWith(
      expect.stringContaining("mockEntity(first: 100"),
      "sk_test",
      undefined,
      undefined,  // V1.0.12: 尾参 bearerToken（无 JWT 会话时为 undefined）
    );
    expect(result).toEqual([{ id: 1, userName: "admin" }]);
  });

  it("T16: toPageAsync returns PagedResponse with cursor cache", async () => {
    const transport = createMockTransport();
    transport.executeRawGraphQL = vi.fn<[string, string?, string?, TkwfCallOptions?], any>().mockResolvedValue({
      mockEntity: {
        totalCount: 50,
        nodes: [{ id: 1 }, { id: 2 }],
        pageInfo: { endCursor: "cursor_1", hasNextPage: true },
      },
    });
    const qb = createQueryBuilder<MockEntity>("MockEntity", transport);

    qb.where(x => x.status.eq("Active"));
    qb.select({ id: true });

    const result = await qb.toPageAsync();
    expect(result.totalCount).toBe(50);
    expect(result.items).toHaveLength(2);
    expect(result.pageInfo?.endCursor).toBe("cursor_1");
    // 首页即请求 pageInfo，保证游标可用
    expect(qb["compileGraphQL"]()).toContain("pageInfo { endCursor hasNextPage }");
    // 游标已缓存
    expect(qb["_cursorCache"].has(1)).toBe(true);
    expect(qb["_latestCursor"]).toBe("cursor_1");
  });

  it("T16b: missing/empty pageInfo leaves no cursor and nextPage fails loud", async () => {
    const transport = createMockTransport();
    transport.executeRawGraphQL = vi.fn<[string, string?, string?, TkwfCallOptions?], any>().mockResolvedValue({
      mockEntity: { totalCount: 50, nodes: [{ id: 1 }] },
    });
    const qb = createQueryBuilder<MockEntity>("MockEntity", transport);
    const page = await qb.toPageAsync();
    expect(page.pageInfo).toBeUndefined();
    expect(qb["_cursorCache"].has(1)).toBe(false);
    expect(qb["_latestCursor"]).toBeUndefined();
    let caught: unknown;
    try {
      qb.nextPage();
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ name: "DomainClientError", code: "INVALID_ARGUMENT" });
    expect(qb["_page"]).toBe(1);
    expect(() => createQueryBuilder<MockEntity>("MockEntity", createMockTransport()).nextPage())
      .toThrow(/nextPage\(\) 缺少上一页游标/);
  });

  // ── 注册表 ──

  it("createQueryBuilder throws for unregistered entity", () => {
    expect(() => createQueryBuilder("NonExistentEntity", createMockTransport()))
      .toThrow("No QueryBuilder registered for entity: 'NonExistentEntity'");
  });

  // ── 边界情况 ──

  it("T17: no where clause compiles clean GraphQL", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.select({ id: true });
    const query = qb["compileGraphQL"]();
    expect(query).toContain("mockEntity(first: 100");
    expect(query).not.toContain("where:");
  });

  it("T18: special characters in string values are escaped", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.userName.eq('admin"'));
    const filter = qb["_filters"][0] as any;
    // 转义后的值应为 JSON.stringify('admin"') = '"admin\\""'
    const serialized = QueryBuilderBase.toHCWhereCondition(filter);
    expect(serialized).toContain('"admin\\""');
  });

  it("T19: null filter value serializes correctly", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.userName.eq(null as any));
    const filter = qb["_filters"][0] as any;
    const serialized = QueryBuilderBase.toHCWhereCondition(filter);
    expect(serialized).toContain("null");
  });

  it("T20: deep nesting (3+ levels AND/OR)", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.userName.eq("1").and(x => x.status.eq("Pending")).and(x => x.createTime.eq("3")));
    expect(qb["_filters"].length).toBe(1);
    const filter = qb["_filters"][0] as any;
    expect(filter.and).toHaveLength(3);
  });

  it("T21: empty CompoundNode throws on and/or", () => {
    const node = new CompoundNode<any>("and", []);
    expect(() => node.and((x: any) => x)).toThrow("empty compound predicate");
    expect(() => node.or((x: any) => x)).toThrow("empty compound predicate");
  });

  it("T22: nextPage/prevPage cursor management", async () => {
    const transport = createMockTransport();
    transport.executeRawGraphQL = vi.fn<[string, string?, string?, TkwfCallOptions?], any>().mockResolvedValue({
      mockEntity: {
        totalCount: 50, nodes: [{ id: 1 }],
        pageInfo: { endCursor: "cursor_1", hasNextPage: true },
      },
    });
    const qb = createQueryBuilder<MockEntity>("MockEntity", transport);
    qb.select({ id: true });
    await qb.toPageAsync();
    // nextPage 使用缓存的游标
    qb.nextPage(20);
    expect(qb["_page"]).toBe(2);
    expect(qb["_pageSize"]).toBe(20);
    expect(qb["_afterCursor"]).toBe("cursor_1");
    // prevPage 回到第 1 页
    qb.prevPage();
    expect(qb["_page"]).toBe(1);
    expect(qb["_afterCursor"]).toBeUndefined();
  });

  it("T23: registerQueryBuilder warns on duplicate registration", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const factory = (t: any, f: string, s?: string) => new MockEntityQueryBuilder(t, f, s);
    registerQueryBuilder("MockEntity", factory);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("Duplicate registration"),
    );
    warnSpy.mockRestore();
  });

  it("T24: empty array in/nin serializes correctly", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.userName.in([]));
    const filter = qb["_filters"][0] as any;
    expect(filter).toEqual({ userName: { in: [] } });
  });

  it("T25: formatScalar throws on NaN/Infinity", () => {
    expect(() => QueryBuilderBase["formatScalar"](NaN)).toThrow();
    expect(() => QueryBuilderBase["formatScalar"](Infinity)).toThrow();
  });

  // ── v1.0.5 基类去重化（compileGraphQL/createOrderByProxy/操作符工厂下沉到 SDK） ──

  it("T26: metadata-driven createFieldsProxy maps gqlTypes via createOperators", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    // userName → "String" → createStringOps
    qb.where(x => x.userName.contains("a"));
    expect(qb["_filters"][0]).toEqual({ userName: { contains: "a" } });
    // isDeleted → "Boolean" → createBooleanOps
    qb.where(x => x.isDeleted.isFalse());
    expect(qb["_filters"][1]).toEqual({ isDeleted: { eq: false } });
    // amount → "Decimal" → createDecimalOps
    qb.where(x => x.amount.gt("100"));
    expect(qb["_filters"][2]).toEqual({ amount: { gt: decimalLit("100") } });
    // createTime → "DateTime" → createDateOps
    qb.where(x => x.createTime.lte("2024-01-01"));
    expect(qb["_filters"][3]).toEqual({ createTime: { lte: "2024-01-01" } });
  });

  it("T27: compileGraphQL from base class matches entity resolver + default fields", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    const query = qb["compileGraphQL"]();
    expect(query).toBe(
      "query { mockEntity(first: 100) { totalCount nodes { id userName status amount createTime isDeleted } pageInfo { endCursor hasNextPage } } }",
    );
  });

  it("T28: createOrderByProxy from base returns SortNode with field", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.orderBy(x => x.createTime.desc());
    expect(qb["_sorts"]).toEqual([{ field: "createTime", desc: true }]);
    // 基类代理返回的 SortNode 携带 dummyAsc/dummyDesc 方法
    const node = (qb as any)["createOrderByProxy"]().createTime as SortNode;
    expect(node.field).toBe("createTime");
    expect(node.isDesc).toBe(false);
    expect(node.desc().isDesc).toBe(true);
    expect(node.asc().isDesc).toBe(false);
  });

  it("T29: imported SDK operator factories produce identical filters", () => {
    const ops = createStringOps<MockEntityFields>("userName", {} as MockEntityFields);
    expect(ops.eq("admin").toFilter()).toEqual({ userName: { eq: "admin" } });
    const numOps = createNumberOps<MockEntityFields>("id", {} as MockEntityFields);
    expect(numOps.gt(100).toFilter()).toEqual({ id: { gt: 100 } });
    const decOps = createDecimalOps<MockEntityFields>("amount", {} as MockEntityFields);
    expect(decOps.gt("100.5").toFilter()).toEqual({ amount: { gt: decimalLit("100.5") } });
    const dateOps = createDateOps<MockEntityFields>("createTime", {} as MockEntityFields);
    expect(dateOps.lte("2024-01-01").toFilter()).toEqual({ createTime: { lte: "2024-01-01" } });
    const boolOps = createBooleanOps<MockEntityFields>("isDeleted", {} as MockEntityFields);
    expect(boolOps.isTrue().toFilter()).toEqual({ isDeleted: { eq: true } });
    // createOperators 按 gqlType 路由到对应分族工厂
    const routed = createOperators<MockEntityFields>(
      "status", "String", {} as MockEntityFields,
    ) as StringFieldOperators<MockEntityFields>;
    expect(routed.eq("Active").toFilter()).toEqual({ status: { eq: "Active" } });
    // v4.10.179: @tkwf/enum 标记路由到 EnumFieldOperators（原始字面量）
    const routedEnum = createOperators<MockEntityFields>(
      "status", ENUM_META_TYPE, {} as MockEntityFields,
    ) as EnumFieldOperators<MockEntityFields>;
    expect(routedEnum.eq("Active").toFilter()).toEqual({ status: { eq: enumLit("Active") } });
    const directEnumOps = createEnumOps<MockEntityFields>("status", {} as MockEntityFields);
    expect(directEnumOps.in(["Active", "Pending"]).toFilter()).toEqual({
      status: { in: [enumLit("Active"), enumLit("Pending")] },
    });
    // dummyAsc/dummyDesc 为纯函数，返回新的 SortNode
    expect(typeof dummyAsc).toBe("function");
    expect(typeof dummyDesc).toBe("function");
  });

  it("v4.10.184: createOperators routes via scalar registry wire (UnsignedByte number; no hand-written list drift)", () => {
    const flagsOps = createOperators<any>("flags", "UnsignedByte", {});
    expect(flagsOps.gt(5).toFilter()).toEqual({ flags: { gt: 5 } });
    expect(flagsOps.contains).toBeUndefined();
    expect(createOperators<any>("id", "Long", {}).gte(10).toFilter()).toEqual({ id: { gte: 10 } });
    expect(typeof createOperators<any>("link", "URL", {}).contains).toBe("function");

    for (const [name, def] of Object.entries(KNOWN_SCALARS)) {
      const ops = createOperators<any>(name, name, {});
      if (def.wire === "string") {
        expect(typeof ops.contains, `${name} string`).toBe("function");
      } else if (def.wire === "number" || def.wire === "bigint") {
        expect(typeof ops.gt, `${name} number`).toBe("function");
        expect(ops.contains, `${name} no string ops`).toBeUndefined();
      } else if (def.wire === "decimal" || def.wire === "date-time" || def.wire === "date") {
        expect(typeof ops.gt, `${name} comparable`).toBe("function");
        expect(ops.contains, `${name} no string ops`).toBeUndefined();
      } else if (def.wire === "boolean") {
        expect(typeof ops.isTrue, `${name} boolean`).toBe("function");
      }
    }
  });

  // ── v1.0.7: 操作符补齐（isNull/isNotNull） ──

  it("T30: string isNull / isNotNull operators", () => {
    let qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.userName.isNull());
    expect(qb["_filters"]).toEqual([{ userName: { eq: null } }]);

    qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.userName.isNotNull());
    expect(qb["_filters"]).toEqual([{ userName: { neq: null } }]);
  });

  it("T31: number isNull / isNotNull operators", () => {
    let qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.amount.isNull());
    expect(qb["_filters"]).toEqual([{ amount: { eq: null } }]);

    qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.amount.isNotNull());
    expect(qb["_filters"]).toEqual([{ amount: { neq: null } }]);
  });

  it("T32: date isNull / isNotNull operators", () => {
    let qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.createTime.isNull());
    expect(qb["_filters"]).toEqual([{ createTime: { eq: null } }]);

    qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.createTime.isNotNull());
    expect(qb["_filters"]).toEqual([{ createTime: { neq: null } }]);
  });

  // ── v1.0.7: 字符串取反操作符 ──

  it("T33: string negation operators (ncontains/nstartsWith/nendsWith)", () => {
    let qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.userName.ncontains("admin"));
    expect(qb["_filters"]).toEqual([{ userName: { ncontains: "admin" } }]);

    qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.userName.nstartsWith("a"));
    expect(qb["_filters"]).toEqual([{ userName: { nstartsWith: "a" } }]);

    qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.userName.nendsWith("z"));
    expect(qb["_filters"]).toEqual([{ userName: { nendsWith: "z" } }]);
  });

  // ── v1.0.7: countAsync ──

  it("T34: compileGraphQLCountMode produces correct GraphQL", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.status.eq("Active"));
    const query = qb["compileGraphQLCountMode"]();
    expect(query).toBe(
      'query { mockEntity(first: 1 where: { status: { eq: Active } }) { totalCount } }',
    );
  });

  it("T35: countAsync returns totalCount from response", async () => {
    const transport = createMockTransport();
    vi.mocked(transport.executeRawGraphQL).mockResolvedValue({
      mockEntity: { totalCount: 42 },
    } as any);
    const qb = createQueryBuilder<MockEntity>("MockEntity", transport);
    qb.where(x => x.status.eq("Active"));
const count = await qb.countAsync();
    expect(count).toBe(42);
    expect(transport.executeRawGraphQL).toHaveBeenCalledWith(
      expect.stringContaining("totalCount"),
      undefined,
      undefined,
      undefined,  // V1.0.12: 尾参 bearerToken（无 JWT 会话时为 undefined）
    );
  });

  it("T36: countAsync returns 0 when totalCount missing", async () => {
    const transport = createMockTransport();
    vi.mocked(transport.executeRawGraphQL).mockResolvedValue({
      mockEntity: {},
    } as any);
    const qb = createQueryBuilder<MockEntity>("MockEntity", transport);
    const count = await qb.countAsync();
    expect(count).toBe(0);
  });

  it("T37: countAsync throws on missing resolver field", async () => {
    const transport = createMockTransport();
    vi.mocked(transport.executeRawGraphQL).mockResolvedValue({} as any);
    const qb = createQueryBuilder<MockEntity>("MockEntity", transport);
    await expect(qb.countAsync()).rejects.toThrow("missing resolver field");
  });

  // ── v1.0.7: whereGroup ──

  it("T38: whereGroup AND produces nested filter", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.whereGroup(g => g.and(f => f.status.eq("Active")).and(f => f.amount.gt("100")));
    expect(qb["_filters"]).toEqual([
      { and: [{ status: { eq: enumLit("Active") } }, { amount: { gt: decimalLit("100") } }] },
    ]);
  });

  it("T39: whereGroup with single predicate is flattened", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.whereGroup(g => g.and(f => f.status.eq("Active")));
    expect(qb["_filters"]).toEqual([{ status: { eq: enumLit("Active") } }]);
  });

  it("T40: whereGroup empty group produces no filter", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.whereGroup(g => {});
    expect(qb["_filters"]).toEqual([]);
  });

  it("T41: whereGroup composes with existing where", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.status.eq("Active"));
    qb.whereGroup(g => g.and(f => f.amount.gt("100")).and(f => f.amount.lt("200")));
    expect(qb["_filters"]).toEqual([
      { status: { eq: enumLit("Active") } },
      { and: [{ amount: { gt: decimalLit("100") } }, { amount: { lt: decimalLit("200") } }] },
    ]);
  });

  // ── v1.0.7: clone ──

  it("T42: clone creates independent copy", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.status.eq("Active"));
    qb.orderBy(x => x.createTime.desc());
    qb.select({ id: true, userName: true });

    const cloned = qb.clone();
    // 修改原查询不影响克隆
    qb.where(x => x.amount.gt("100"));
    qb.orderBy(x => x.id.asc());
    qb.select({ id: true });

    expect(cloned["_filters"]).toEqual([{ status: { eq: enumLit("Active") } }]);
    expect(cloned["_sorts"]).toEqual([{ field: "createTime", desc: true }]);
    expect(cloned["_fields"]).toEqual(["id", "userName"]);
    // 原查询已变化
    expect(qb["_filters"]).toHaveLength(2);
    expect(qb["_sorts"]).toEqual([{ field: "id", desc: false }]);
    expect(qb["_fields"]).toEqual(["id"]);
  });

  it("T43: clone copies page state and cursor cache", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb["_cursorCache"].set(1, "cursor_1");
    qb["_cursorCache"].set(2, "cursor_2");
    qb.page(3, 50);
    qb["_latestCursor"] = "cursor_2";

    const cloned = qb.clone();
    expect(cloned["_page"]).toBe(3);
    expect(cloned["_pageSize"]).toBe(50);
    expect(cloned["_cursorCache"].get(1)).toBe("cursor_1");
    expect(cloned["_latestCursor"]).toBe("cursor_2");
  });

  // ── v1.0.7: orderByField / thenByField ──

  it("T44: orderByField sets sort with ASC default", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.orderByField("createTime");
    expect(qb["_sorts"]).toEqual([{ field: "createTime", desc: false }]);
  });

  it("T45: orderByField DESC direction", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.orderByField("createTime", "DESC");
    expect(qb["_sorts"]).toEqual([{ field: "createTime", desc: true }]);
  });

  it("T46: thenByField appends sort", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.orderByField("status", "ASC").thenByField("createTime", "DESC");
    expect(qb["_sorts"]).toEqual([
      { field: "status", desc: false },
      { field: "createTime", desc: true },
    ]);
  });

  it("T47: orderByField overrides previous sorts, thenByField appends", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.orderByField("id", "DESC");
    qb.orderByField("status"); // 覆盖
    expect(qb["_sorts"]).toEqual([{ field: "status", desc: false }]);
    qb.thenByField("createTime", "DESC"); // 追加
    expect(qb["_sorts"]).toEqual([
      { field: "status", desc: false },
      { field: "createTime", desc: true },
    ]);
  });

  // ── v1.0.7: 聚合查询 ──

  it("T48: AggregateFieldsBuilder accumulates fields", () => {
    const builder = new AggregateFieldsBuilder<any>();
    builder.sum((f: any) => f.amount);
    builder.count();
    builder.avg((f: any) => f.quantity);
    builder.min((f: any) => f.price);
    builder.max((f: any) => f.total);
    expect(builder.sumFields).toEqual(["amount"]);
    expect(builder.hasCount).toBe(true);
    expect(builder.avgFields).toEqual(["quantity"]);
    expect(builder.minFields).toEqual(["price"]);
    expect(builder.maxFields).toEqual(["total"]);
  });

  it("T49: compileGraphQLAggregateMode produces correct GraphQL", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.aggregate(a => a.sum(f => f.amount).count());
    const query = qb["compileGraphQLAggregateMode"]();
    expect(query).toBe(
      "query { mockEntity_aggregate { _count _sum { amount } } }",
    );
  });

  it("T50: aggregate respects where conditions", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.status.eq("Active"));
    qb.aggregate(a => a.sum(f => f.amount).count());
    const query = qb["compileGraphQLAggregateMode"]();
    expect(query).toContain('where: { status: { eq: Active } }');
  });

  it("T51: toAggregateAsync returns AggregateResponse", async () => {
    const transport = createMockTransport();
    vi.mocked(transport.executeRawGraphQL).mockResolvedValue({
      mockEntity_aggregate: { _count: 10, _sum: { amount: 1000 } },
    } as any);
    const qb = createQueryBuilder<MockEntity>("MockEntity", transport);
    qb.aggregate(a => a.sum(f => f.amount).count());
    const result = await qb.toAggregateAsync();
    expect(result._count).toBe(10);
    expect(result._sum).toEqual({ amount: 1000 });
  });

  it("T52: toAggregateAsync throws when aggregate() is not called", async () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    await expect(qb.toAggregateAsync()).rejects.toThrow(
      "aggregate() must be called before toAggregateAsync()",
    );
  });

  it("T53: toAggregateAsync throws on missing resolver field", async () => {
    const transport = createMockTransport();
    vi.mocked(transport.executeRawGraphQL).mockResolvedValue({} as any);
    const qb = createQueryBuilder<MockEntity>("MockEntity", transport);
    qb.aggregate(a => a.count());
    await expect(qb.toAggregateAsync()).rejects.toThrow("missing aggregate resolver field");
  });

  it("T54: aggregate count only (no numeric fields)", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.aggregate(a => a.count());
    const query = qb["compileGraphQLAggregateMode"]();
    expect(query).toBe("query { mockEntity_aggregate { _count } }");
  });

  it("T55: compileGraphQLAggregateMode with avg/min/max", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.aggregate(a => a.avg(f => f.amount).min(f => f.amount).max(f => f.amount));
    const query = qb["compileGraphQLAggregateMode"]();
    expect(query).toBe(
      "query { mockEntity_aggregate { _avg { amount } _min { amount } _max { amount } } }",
    );
  });

  it("T56: toAggregateAsync with avg/min/max response", async () => {
    const transport = createMockTransport();
    vi.mocked(transport.executeRawGraphQL).mockResolvedValue({
      mockEntity_aggregate: {
        _count: 10, _sum: { amount: 1000 },
        _avg: { amount: 100 }, _min: { amount: 50 }, _max: { amount: 200 },
      },
    } as any);
    const qb = createQueryBuilder<MockEntity>("MockEntity", transport);
    qb.aggregate(a => a.sum(f => f.amount).count().avg(f => f.amount).min(f => f.amount).max(f => f.amount));
    const result = await qb.toAggregateAsync();
    expect(result._count).toBe(10);
    expect(result._sum).toEqual({ amount: 1000 });
    expect(result._avg).toEqual({ amount: 100 });
    expect(result._min).toEqual({ amount: 50 });
    expect(result._max).toEqual({ amount: 200 });
  });

  it("T57: clone copies aggregate state", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.aggregate(a => a.sum(f => f.amount).count());
    const cloned = qb.clone();
    expect(cloned["_aggregateMode"]).toBe(true);
    expect(cloned["_aggregateFields"]).toBeDefined();
    // 原查询 aggregate 状态不变
    expect(qb["_aggregateMode"]).toBe(true);
  });

  it("T58: aggregate with where compiles correctly", () => {
    const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
    qb.where(x => x.status.eq("Active"));
    qb.aggregate(a => a.count());
    const query = qb["compileGraphQLAggregateMode"]();
    expect(query).toBe(
      'query { mockEntity_aggregate(where: { status: { eq: Active } }) { _count } }',
    );
  });

  it("T59: export AggregateResponse, AggregateFieldsBuilder, GroupBuilder from index", async () => {
    // 验证这些类型可以从 index.ts 导入
    const mod = await import("./index");
    expect(mod.AggregateResponse).toBeDefined();
    expect(mod.AggregateFieldsBuilder).toBeDefined();
    expect(mod.GroupBuilder).toBeDefined();
  });

  // ── v4.10.179: 枚举过滤原始 GraphQL 字面量 ──

  describe("v4.10.179 enum raw literals (EnumFieldOperators)", () => {
    function captureThrow(fn: () => unknown): unknown {
      try {
        fn();
      } catch (error) {
        return error;
      }
      return undefined;
    }

    it("enum operators wrap GraphQLRawLiteral and compile bare GraphQL tokens (eq/neq/in/nin/isNull/isNotNull)", () => {
      const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
      qb.where(x => x.status.eq("Active"));
      expect(qb["_filters"]).toEqual([{ status: { eq: enumLit("Active") } }]);
      expect(qb["compileGraphQL"]()).toContain("where: { status: { eq: Active } }");
      expect(qb["compileGraphQL"]()).not.toContain('"Active"');

      const neqQb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
      neqQb.where(x => x.status.neq("Pending"));
      expect(neqQb["_filters"]).toEqual([{ status: { neq: enumLit("Pending") } }]);
      expect(neqQb["compileGraphQL"]()).toContain("where: { status: { neq: Pending } }");

      const inQb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
      inQb.where(x => x.status.in(["Active", "Pending"]));
      expect(inQb["_filters"]).toEqual([
        { status: { in: [enumLit("Active"), enumLit("Pending")] } },
      ]);
      expect(inQb["compileGraphQL"]()).toContain("where: { status: { in: [Active, Pending] } }");

      const ninQb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
      ninQb.where(x => x.status.nin(["Active"]));
      expect(ninQb["compileGraphQL"]()).toContain("where: { status: { nin: [Active] } }");

      const nullQb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
      nullQb.where(x => x.status.isNull());
      expect(nullQb["compileGraphQL"]()).toContain("where: { status: { eq: null } }");

      const notNullQb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
      notNullQb.where(x => x.status.isNotNull());
      expect(notNullQb["compileGraphQL"]()).toContain("where: { status: { neq: null } }");
    });

    it("invalid GraphQL names fail loud with INVALID_ARGUMENT at where() predicate construction (eq/in), not at compile time", () => {
      const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
      const eqError = captureThrow(() => qb.where(x => x.status.eq("Bad-Name")));
      expect(eqError).toBeInstanceOf(DomainClientError);
      expect(eqError).toMatchObject({ name: "DomainClientError", code: "INVALID_ARGUMENT" });
      expect((eqError as Error).message).toContain("Bad-Name");
      expect(qb["_filters"]).toHaveLength(0);

      const listError = captureThrow(() => qb.where(x => x.status.in(["Active", "Bad-Name"])));
      expect(listError).toBeInstanceOf(DomainClientError);
      expect(listError).toMatchObject({ name: "DomainClientError", code: "INVALID_ARGUMENT" });
      expect((listError as Error).message).toContain("Bad-Name");
      expect(qb["_filters"]).toHaveLength(0);

      const ops = createEnumOps<MockEntityFields>("status", {} as MockEntityFields);
      for (const bad of ["Bad-Name", "1Active", "", "A B", "Active;x", "Active?"]) {
        const error = captureThrow(() => ops.eq(bad));
        expect(error).toBeInstanceOf(DomainClientError);
        expect(error).toMatchObject({ name: "DomainClientError", code: "INVALID_ARGUMENT" });
      }
      const ninError = captureThrow(() => ops.nin(["Active", "Bad Name"]));
      expect(ninError).toBeInstanceOf(DomainClientError);
      expect(ninError).toMatchObject({ code: "INVALID_ARGUMENT" });
      // 合法 GraphQL Name（含下划线/数字后缀/大小写）通过
      expect(ops.eq("_active_2").toFilter()).toEqual({ status: { eq: enumLit("_active_2") } });
    });

    it("plain string fields keep quoting for enum-like values (userName.eq)", () => {
      const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
      qb.where(x => x.userName.eq("Active"));
      expect(qb["_filters"]).toEqual([{ userName: { eq: "Active" } }]);
      expect(qb["compileGraphQL"]()).toContain('where: { userName: { eq: "Active" } }');
      const inQb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
      inQb.where(x => x.userName.in(["Active", "Pending"]));
      expect(inQb["compileGraphQL"]()).toContain('where: { userName: { in: ["Active", "Pending"] } }');
    });

    it("formatScalar/toHCWhereCondition recognize raw literals, re-validate kind/value, and fail loud on unknown or invalid kind", () => {
      const formatScalar = QueryBuilderBase["formatScalar"] as (value: unknown) => string;
      expect(formatScalar(new GraphQLRawLiteral("enum", "Active"))).toBe("Active");
      expect(formatScalar(new GraphQLRawLiteral("decimal", "1234.5678"))).toBe("1234.5678");
      expect(formatScalar(new GraphQLRawLiteral("decimal", "-1.5e+3"))).toBe("-1.5e+3");
      expect(formatScalar(new GraphQLRawLiteral("decimal", "0"))).toBe("0");
      expect(formatScalar(new GraphQLRawLiteral("decimal", "12.5"))).toBe("12.5");

      const unknownKind = captureThrow(() =>
        formatScalar(new GraphQLRawLiteral("bogus" as unknown as "enum", "x")),
      );
      expect(unknownKind).toBeInstanceOf(DomainClientError);
      expect(unknownKind).toMatchObject({ code: "INVALID_ARGUMENT" });
      expect((unknownKind as Error).message).toContain("bogus");
      expect((unknownKind as Error).message).not.toContain("[object Object]");

      for (const bad of ["Bad-Name", "1Active", "", "A B"]) {
        const error = captureThrow(() => formatScalar(new GraphQLRawLiteral("enum", bad)));
        expect(error).toBeInstanceOf(DomainClientError);
        expect(error).toMatchObject({ code: "INVALID_ARGUMENT" });
      }
      for (const bad of ["", "abc", "1.2.3", "12..3", "NaN", "1e", ".5", "12.", "+1", "01"]) {
        const error = captureThrow(() => formatScalar(new GraphQLRawLiteral("decimal", bad)));
        expect(error).toBeInstanceOf(DomainClientError);
        expect(error).toMatchObject({ code: "INVALID_ARGUMENT" });
      }

      const serialize = QueryBuilderBase["toHCWhereCondition"] as (condition: object) => string;
      expect(serialize({ status: { eq: new GraphQLRawLiteral("enum", "Active") } })).toBe(
        "{ status: { eq: Active } }",
      );
      expect(
        serialize({
          status: { in: [new GraphQLRawLiteral("enum", "Active"), new GraphQLRawLiteral("enum", "Pending")] },
        }),
      ).toBe("{ status: { in: [Active, Pending] } }");

      // v4.10.212 (C-61 / N-3)：构造期即 fail-loud（不依赖编译阶段二次校验）
      const ctorBadEnum = captureThrow(() => new GraphQLRawLiteral("enum", "Bad-Name"));
      expect(ctorBadEnum).toBeInstanceOf(DomainClientError);
      expect((ctorBadEnum as Error).message).toContain("Bad-Name");
      const ctorBadDecimal = captureThrow(() => new GraphQLRawLiteral("decimal", "12."));
      expect(ctorBadDecimal).toBeInstanceOf(DomainClientError);
      const ctorBigIntKind = captureThrow(() => new GraphQLRawLiteral(1n as unknown as "enum", "x"));
      expect(ctorBigIntKind).toBeInstanceOf(DomainClientError);
      expect((ctorBigIntKind as Error).message).toContain("1");

      // v4.10.212 (C-61 / N-1)：BigInt 输入不得令错误消息 JSON.stringify 抛 TypeError
      const opsForBigInt = createEnumOps<MockEntityFields>("status", {} as MockEntityFields);
      const bigIntErr = captureThrow(() => opsForBigInt.eq(1n as unknown as string));
      expect(bigIntErr).toBeInstanceOf(DomainClientError);
      expect((bigIntErr as Error).message).toContain("1");
      expect(bigIntErr).toMatchObject({ code: "INVALID_ARGUMENT" });
      const badCondition = captureThrow(() =>
        serialize({ status: { eq: new GraphQLRawLiteral("bogus" as unknown as "enum", "x") } }),
      );
      expect(badCondition).toBeInstanceOf(DomainClientError);
      expect(badCondition).toMatchObject({ code: "INVALID_ARGUMENT" });
      expect(serialize({ userName: { eq: "Active" } })).toBe('{ userName: { eq: "Active" } }');
    });
  });

  // V1.0.12（Oracle 代码审核 S1/M3）：JWT 会话 bearerToken 透传 + clone 继承
  describe("V1.0.12 JWT session bearerToken propagation", () => {
    it("bearerToken 透传到 executeRawGraphQL 第 3 参", async () => {
      const transport = createMockTransport();
      const qb = createQueryBuilder<MockEntity>("MockEntity", transport, "sk", undefined, "tk-bearer");
      (transport as unknown as { executeRawGraphQL: ReturnType<typeof vi.fn> }).executeRawGraphQL.mockResolvedValue({
        mockEntity: { nodes: [] },
      });

      await qb.toListAsync();

      expect(transport.executeRawGraphQL).toHaveBeenCalledWith(
        expect.stringContaining("mockEntity"),
        "sk",
        "tk-bearer",
        undefined,
      );
    });

    it("clone() 继承 _bearerToken（Oracle M3 修复）", async () => {
      const transport = createMockTransport();
      const qb = createQueryBuilder<MockEntity>("MockEntity", transport, "sk", undefined, "tk-bearer");
      const cloned = qb.clone() as unknown as { _bearerToken?: string };

      expect(cloned._bearerToken).toBe("tk-bearer");
      void transport;
    });

    it("forwards TkwfCallOptions through QueryBuilder terminal methods", async () => {
      const transport = createMockTransport();
      vi.mocked(transport.executeRawGraphQL).mockResolvedValue({
        mockEntity: { totalCount: 1, nodes: [] },
      } as any);
      const qb = createQueryBuilder<MockEntity>("MockEntity", transport, "sk", undefined, "tk-bearer");
      const options = { timeoutMs: 250, tenantId: null, idempotencyKey: "q-key" };
      await qb.toListAsync(options);
      expect(transport.executeRawGraphQL).toHaveBeenCalledWith(
        expect.stringContaining("mockEntity"),
        "sk",
        "tk-bearer",
        options,
      );
    });
  });

  // v4.10.169 S1 审核 MAJOR-1：resolverField 显式消费（IR 注册元数据 / 显式传参），禁止 camelCase 启发式回落
  describe("S1 MAJOR-1 resolverField is explicit (no deriveResolverField fallback)", () => {
    const factory = (transport: any, field: string, sessionKey?: string) =>
      new MockEntityQueryBuilder(transport, field, sessionKey);

    it("uses resolverField from registration metadata", () => {
      resetQueryBuilderRegistry();
      registerQueryBuilder("MockEntity", factory, "getMockEntities");
      const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport());
      expect(qb["compileGraphQL"]()).toContain("getMockEntities(first: 100)");
    });

    it("explicit resolverField argument overrides registration metadata", () => {
      const qb = createQueryBuilder<MockEntity>("MockEntity", createMockTransport(), undefined, "explicitResolver");
      expect(qb["compileGraphQL"]()).toContain("explicitResolver(first: 100)");
    });

    it("fails loud when neither registration nor caller supplies resolverField", () => {
      resetQueryBuilderRegistry();
      registerQueryBuilder("MockEntity", factory);
      expect(() => createQueryBuilder<MockEntity>("MockEntity", createMockTransport()))
        .toThrow("No resolverField for entity: 'MockEntity'");
    });

    it("registerQueryBuilder validates entityName / resolverField", () => {
      expect(() => registerQueryBuilder("  ", factory)).toThrow(/entityName/);
      expect(() => registerQueryBuilder("X", factory, "  ")).toThrow(/resolverField/);
    });
  });
});