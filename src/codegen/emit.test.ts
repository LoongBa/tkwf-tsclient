// v4.10.169 (ADR150 / S1.3): IR → ts-client.g.ts / GraphQL_Api.md 发射器测试
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { extractContractIR, renderTsClient, renderGraphQLApiDoc } from "./index";
import type { ContractIR } from "./extract";
import { RestTransport, type TkwfRestOperationMeta } from "../rest-transport";

const fixture = (name: string): string =>
  fileURLToPath(new URL(`../../test-fixtures/parity/${name}`, import.meta.url));

async function loadIr(): Promise<ContractIR> {
  return extractContractIR({
    schemaText: readFileSync(fixture("schema.graphql"), "utf8"),
    apiContract: JSON.parse(readFileSync(fixture("api-contract.json"), "utf8")),
    errorCodes: JSON.parse(readFileSync(fixture("error-codes.json"), "utf8")),
    config: JSON.parse(readFileSync(fixture("tkwf-codegen.json"), "utf8")),
  });
}

describe("S1.3 TS client emitter (IR only)", () => {
  it("renders header contractHash, Query/Mutation, G6 maps, authoritative services and QueryBuilder", async () => {
    const ir = await loadIr();
    const ts = renderTsClient(ir);

    expect(ts).toContain(`// contractHash: ${ir.contractHash}`);
    expect(ts).toContain('import type { ChainablePromise, TkwfCallOptions, TkwfRestOperationMeta } from "@tkwf/tsclient";');
    expect(ts).toContain("export const Query = {");
    expect(ts).toContain("export const Mutation = {");
    expect(ts).toContain("export const operationSelection = {");
    expect(ts).toContain("export const operationKinds:");
    expect(ts).toContain("export const operationVariableTypes:");

    // v4.10.174 (ADR159): REST IR 元数据权威输出（controller 级 module 字段 + binding 原序）
    expect(ts).toContain("export const restOperations: Readonly<Record<string, TkwfRestOperationMeta>> = {");
    expect(ts).toContain(
      '  getChannelConfigs: { method: "GET", route: "/channel-configs", moduleKey: "", moduleDefaultPrefix: "", bindings: [] },',
    );
    expect(ts).toContain(
      '  loginByPassword: { method: "POST", route: "/login", moduleKey: "AuthCenter", moduleDefaultPrefix: "auth", ' +
        'bindings: [{ name: "input", source: "Body", wireName: "request", isBodyWrapper: false }] },',
    );
    expect(ts).toContain(
      '  ping: { method: "GET", route: "/ping", moduleKey: "", moduleDefaultPrefix: "", bindings: [] },',
    );

    // 服务名来自 api-contract 权威 controller Name（去 Controller 后缀），不是前缀启发式
    expect(ts).toContain("export interface SystemService {");
    expect(ts).toContain("export interface PaymentLogQueryService {");
    expect(ts).toContain("export interface AuthService {");
    expect(ts).toContain("ping(args?: Record<string, unknown>, options?: TkwfCallOptions): ChainablePromise<boolean>;");
    expect(ts).toContain("paymentLog(args?: PaymentLogArgs, options?: TkwfCallOptions): ChainablePromise<PaymentLogConnection>;");
    expect(ts).toContain("listPaymentLogs(args?: ListPaymentLogsArgs, options?: TkwfCallOptions): ChainablePromise<PaymentLog[]>;");
    expect(ts).toContain("loginByPassword(args?: Record<string, unknown>, options?: TkwfCallOptions): ChainablePromise<LoginPayload>;");

    // selection 使用裸键 + 双引号值（@tkwf/tsclient-mock parse-doc 兼容）
    expect(ts).toContain('loginByPassword: "success userName sessionKey isFromPersistentSource",');

    // G6 表：操作 kind 与变量类型（全量 GraphQL schema，含无参操作）
    expect(ts).toContain('ping: "query",');
    expect(ts).toContain('loginByPassword: "mutation",');
    expect(ts).toContain("ping: {},");
    expect(ts).toContain(
      'paymentLog: { first: "Int", after: "String", where: "PaymentLogFilterInput", order: "[PaymentLogSortInput!]" },',
    );

    // 输入列表字段（S1 MAJOR-2 修正：外层可空 + 元素非空 → Array<T> | null）
    expect(ts).toContain("and: Array<PaymentLogFilterInput> | null;");
    expect(ts).toContain("or: Array<PaymentLogFilterInput> | null;");

    // QueryBuilder 来自 IR（resolverField/defaultFields/fields）
    expect(ts).toContain("export interface PaymentLogFields {");
    expect(ts).toContain("  status: EnumFieldOperators<PaymentLogFields>;");
    expect(ts).toContain("  amount: DecimalFieldOperators<PaymentLogFields>;");
    expect(ts).toContain("  remark: StringFieldOperators<PaymentLogFields>;");
    expect(ts).toContain("  StringFieldOperators, NumberFieldOperators, DecimalFieldOperators, EnumFieldOperators,");
    expect(ts).toContain('      status: "@tkwf/enum",');
    expect(ts).toContain('      remark: "String",');
    expect(ts).toContain('return ["id", "amount", "paymentTime", "status", "remark", "tags"];');
    expect(ts).toContain('registerQueryBuilder("PaymentLog"');

    // S1 审核 MAJOR-1: resolverField 显式来自 IR（非常规名 getChannelConfigs ≠ camelCase(ChannelConfig)）
    expect(ts).toContain("export interface ChannelConfigService {");
    expect(ts).toContain("getChannelConfigs(args?: GetChannelConfigsArgs, options?: TkwfCallOptions): ChainablePromise<ChannelConfigConnection>;");
    expect(ts).toContain('registerQueryBuilder("ChannelConfig", (transport, field, sessionKey) =>');
    expect(ts).toContain('  new ChannelConfigQueryBuilder(transport, field, sessionKey), "getChannelConfigs");');

    // S1 审核 MAJOR-2: 列表两层可空性完整渲染（外层 | null / 元素 | null）
    expect(ts).toContain("export interface ChannelConfig {");
    expect(ts).toContain("  labels: Array<string | null> | null;");
    expect(ts).toContain("  tags: Array<string>;");
    expect(ts).toContain("  notes: Array<string> | null;");
    expect(ts).toContain("  regions: Array<string | null>;");
    expect(ts).toContain("export interface GetChannelConfigsArgs {");
    expect(ts).toContain("  names?: Array<string | null> | null;");
    expect(ts).toContain("  labels?: Array<string> | null;");
    expect(ts).toContain("  ids: Array<number>;");
  });

  it("v4.10.181 (ADR163): emits @tkwf/decimal marker only before DTO type-interface Decimal fields (scalar + list), not Args", async () => {
    const ir = await loadIr();
    const baseTs = renderTsClient(ir);
    // 与 mock parse-doc/parse-dto 消费的精确片段一致（属性前紧邻一行、同缩进）
    expect(baseTs).toContain("  /** @tkwf/decimal */\n  amount: string;");
    expect(baseTs.split("@tkwf/decimal").length - 1).toBe(1);

    const mutated = structuredClone(ir);
    const paymentLog = mutated.types.find((t) => t.name === "PaymentLog")!;
    paymentLog.fields.push(
      {
        name: "optionalAmount",
        gqlType: "Decimal",
        isNonNull: false,
        isList: false,
        isScalar: true,
      },
      {
        name: "amounts",
        gqlType: "Decimal",
        isNonNull: true,
        isList: true,
        listElemNonNull: true,
        isScalar: true,
      },
      {
        name: "nullableAmounts",
        gqlType: "Decimal",
        isNonNull: false,
        isList: true,
        listElemNonNull: false,
        isScalar: true,
      },
    );
    const listOp = mutated.operations.find((o) => o.field === "listPaymentLogs")!;
    listOp.args.push({
      name: "amount",
      gqlType: "Decimal",
      isNonNull: true,
      isList: false,
      variableType: "Decimal!",
    });
    const ts = renderTsClient(mutated);
    // 真实 emitter 形态：标量/可空标量/列表/可空列表含可空元素；列表 Decimal 字段同样带标记（isList 不影响标记）
    expect(ts).toContain("  /** @tkwf/decimal */\n  optionalAmount: string | null;");
    expect(ts).toContain("  /** @tkwf/decimal */\n  amounts: Array<string>;");
    expect(ts).toContain("  /** @tkwf/decimal */\n  nullableAmounts: Array<string | null> | null;");
    const argsStart = ts.indexOf("export interface ListPaymentLogsArgs {");
    expect(argsStart).toBeGreaterThan(0);
    const argsEnd = ts.indexOf("\n}", argsStart);
    const argsBlock = ts.slice(argsStart, argsEnd);
    expect(argsBlock).toContain("  amount: string;");
    expect(argsBlock).not.toContain("@tkwf/decimal");
    // 原 PaymentLog.amount + 新增 3 个 DTO 字段（Args 不发）
    expect(ts.split("@tkwf/decimal").length - 1).toBe(4);
  });

  it("v4.10.174: emitted restOperations drives RestTransport (emit -> runtime chain)", async () => {
    const ir = await loadIr();
    const ts = renderTsClient(ir);
    const match = ts.match(/export const restOperations:[^=]+= (\{[\s\S]*?\n\});/);
    expect(match).not.toBeNull();
    const restOperations = new Function(`return (${match![1]});`)() as Record<
      string,
      TkwfRestOperationMeta
    >;
    expect(restOperations.loginByPassword).toEqual({
      method: "POST",
      route: "/login",
      moduleKey: "AuthCenter",
      moduleDefaultPrefix: "auth",
      bindings: [{ name: "input", source: "Body", wireName: "request", isBodyWrapper: false }],
    });
    expect(restOperations.ping.route).toBe("/ping");

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      text: () => Promise.resolve("{}"),
      json: () => Promise.resolve({}),
      headers: new Headers(),
    } as Response);
    try {
      const transport = new RestTransport({ url: "http://localhost:5000", restOperations , restPrefixDiagnostics: "off" });
      await transport.execute({
        field: "loginByPassword",
        type: "mutation",
        variables: { input: { userName: "u", password: "p" } },
      });
      expect(fetchSpy.mock.calls[0][0]).toBe("http://localhost:5000/api/auth/login");
      expect(fetchSpy.mock.calls[0][1]?.method).toBe("POST");
      expect(fetchSpy.mock.calls[0][1]?.body).toBe('{"userName":"u","password":"p"}');

      await transport.execute({ field: "ping", type: "query" });
      expect(fetchSpy.mock.calls[1][0]).toBe("http://localhost:5000/api/ping");
      expect(fetchSpy.mock.calls[1][1]?.method).toBe("GET");
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("v4.10.174: emits optional subDomain fields and empty {} when no operation has rest metadata", async () => {
    const ir = await loadIr();
    const login = ir.operations.find((o) => o.field === "loginByPassword")!;
    login.rest = { ...login.rest!, subDomain: "tenant", subDomainRoutePrefix: "t" };
    const ts = renderTsClient(ir);
    expect(ts).toContain(
      'subDomain: "tenant", subDomainRoutePrefix: "t", bindings:',
    );
    expect(ts.indexOf('subDomain: "tenant"')).toBeLessThan(
      ts.indexOf('subDomainRoutePrefix: "t"'),
    );

    const emptyIr = await loadIr();
    for (const op of emptyIr.operations) delete op.rest;
    const tsEmpty = renderTsClient(emptyIr);
    expect(tsEmpty).toContain(
      "export const restOperations: Readonly<Record<string, TkwfRestOperationMeta>> = {\n};",
    );
  });

  it("S3 审核 M-2/M-3: list return element nullability + interface rendered in service signatures", async () => {
    const ir = await extractContractIR({
      schemaText: `
        type Query {
          listA: [String!]!
          listB: [String]
          listC: [String!]
          node: Node
        }
        interface Node { id: ID! }
      `,
      apiContract: {
        schemaVersion: 2,
        domain: "merchant",
        controllers: [{ name: "DummyController", methods: [] }],
      },
      errorCodes: JSON.parse(readFileSync(fixture("error-codes.json"), "utf8")),
      config: { groupOverrides: { listA: "S", listB: "S", listC: "S", node: "S" } },
    });
    const ts = renderTsClient(ir);
    expect(ts).toContain("listA(args?: Record<string, unknown>, options?: TkwfCallOptions): ChainablePromise<string[]>;");
    expect(ts).toContain("listB(args?: Record<string, unknown>, options?: TkwfCallOptions): ChainablePromise<Array<string | null>>;");
    expect(ts).toContain("listC(args?: Record<string, unknown>, options?: TkwfCallOptions): ChainablePromise<string[]>;");
    expect(ts).toContain("node(args?: Record<string, unknown>, options?: TkwfCallOptions): ChainablePromise<Node>;");
    expect(ts).toContain("export interface Node {");
    expect(ts).toContain("  id: string;");
  });

  it("is deterministic (no timestamps or environment-dependent output)", async () => {
    const ir = await loadIr();
    const tsA = renderTsClient(ir);
    const tsB = renderTsClient(ir);
    expect(tsB).toBe(tsA);
    expect(tsA).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:/);

    const docA = renderGraphQLApiDoc(ir);
    const docB = renderGraphQLApiDoc(ir);
    expect(docB).toBe(docA);
    expect(docA).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:/);
  });

  it("renders deterministic GraphQL_Api.md from IR doc config + authoritative services", async () => {
    const ir = await loadIr();
    const doc = renderGraphQLApiDoc(ir);

    expect(doc).toContain(`contractHash: \`${ir.contractHash}\``);
    expect(doc).toContain("# Parity Merchant API 契约");
    expect(doc).toContain("## 一、操作概览（按服务）");
    expect(doc).toContain("| PaymentLogQuery | 2 | 0 | 2 |");
    expect(doc).toContain("| System | 1 | 0 | 1 |");
    expect(doc).toContain("## 二、按服务操作清单");
    expect(doc).toContain("健康检查"); // doc.descriptions
    expect(doc).toContain("## 三、DTO 字段速查");
    expect(doc).toContain("## 四、暴露状态与缺口");
    expect(doc).toContain("| `risky` | schema（mutation） | 🟡 部分暴露 | /payment-logs |");
    expect(doc).toContain("## 五、页面→操作映射");
    expect(doc).toContain("| `/payment-logs` | `paymentLog`, `listPaymentLogs` |");
    // ignoredFields 生效（LoginPayload.isFromPersistentSource 不在 DTO 展开中）
    expect(doc).not.toContain("`isFromPersistentSource`");
  });

  it("v4.10.180: validates scalarWires / decimal family and config.scalars.Decimal conflict", async () => {
    const ir = await loadIr();
    const clone = structuredClone(ir);
    // per-field family mismatch with scalarWires
    clone.queryableEntities.find((e) => e.name === "PaymentLog")!.fields.find((f) => f.name === "amount")!.operatorFamily = "number";
    expect(() => renderTsClient(clone)).toThrow(/operatorFamily.*scalarWires/);

    // scalarWires missing key
    const missing = structuredClone(ir) as ContractIR & { scalarWires: Record<string, unknown> };
    delete missing.scalarWires.Decimal;
    expect(() => renderTsClient(missing)).toThrow(/scalarWires.*Decimal/);

    // scalarWires invalid value
    const badWire = structuredClone(ir) as ContractIR & { scalarWires: Record<string, unknown> };
    badWire.scalarWires.Decimal = "float";
    expect(() => renderTsClient(badWire)).toThrow(/scalarWires\.Decimal/);

    // config.scalars.Decimal non-string conflicts with wire decimal
    const badOverride = structuredClone(ir);
    badOverride.scalars = { Decimal: "number" };
    expect(() => renderTsClient(badOverride)).toThrow(/config\.scalars\.Decimal.*string/);

    // old IR (scalarWires absent) still allowed only with consistent decimal field family
    const legacy = structuredClone(ir);
    delete legacy.scalarWires;
    expect(renderTsClient(legacy)).toContain("amount: DecimalFieldOperators<PaymentLogFields>");
  });

  it("fails loud on invalid IR (missing hash/service/fields/operations)", async () => {
    const ir = await loadIr();

    const noHash = structuredClone(ir);
    noHash.contractHash = "";
    expect(() => renderTsClient(noHash)).toThrow(/contractHash/);
    expect(() => renderGraphQLApiDoc(noHash)).toThrow(/contractHash/);

    const noService = structuredClone(ir);
    noService.operations[0].service = " ";
    expect(() => renderTsClient(noService)).toThrow(/缺少权威服务分组/);

    const emptyOps = structuredClone(ir);
    emptyOps.operations = [];
    expect(() => renderTsClient(emptyOps)).toThrow(/operations 为空/);

    const noFields = structuredClone(ir);
    noFields.queryableEntities[0].fields = [];
    expect(() => renderTsClient(noFields)).toThrow(/fields 为空/);

    const noResolver = structuredClone(ir);
    noResolver.queryableEntities.find((e) => e.name === "ChannelConfig")!.resolverField = " ";
    expect(() => renderTsClient(noResolver)).toThrow(/resolverField/);
  });

  it("renders ContractErrorCodes for config.errorCodes only (ASCII sorted; absent when empty) and fails loud on collisions", async () => {
    const fixtureConfig = JSON.parse(readFileSync(fixture("tkwf-codegen.json"), "utf8"));
    const extractWith = (codes?: string[]) =>
      extractContractIR({
        schemaText: readFileSync(fixture("schema.graphql"), "utf8"),
        apiContract: JSON.parse(readFileSync(fixture("api-contract.json"), "utf8")),
        errorCodes: JSON.parse(readFileSync(fixture("error-codes.json"), "utf8")),
        config: { ...fixtureConfig, ...(codes ? { errorCodes: codes } : {}) },
      });

    const ir = await extractWith(["ROLE_DENIED", "ACCOUNT_FROZEN"]);
    const ts = renderTsClient(ir);
    expect(ts).toContain("// ===== Consumer Open Business Error Codes (config.errorCodes) =====");
    expect(ts).toContain("export const ContractErrorCodes: Readonly<{");
    const blockStart = ts.indexOf("export const ContractErrorCodes: Readonly<{");
    const blockEnd = ts.indexOf("};", blockStart);
    const block = ts.slice(blockStart, blockEnd + 2);
    expect(block).toBe(
      [
        "export const ContractErrorCodes: Readonly<{",
        "  AccountFrozen: string;",
        "  RoleDenied: string;",
        "}> = {",
        '  AccountFrozen: "ACCOUNT_FROZEN",',
        '  RoleDenied: "ROLE_DENIED",',
        "};",
      ].join("\n"),
    );

    const reversed = structuredClone(ir);
    reversed.errorCodes = reversed.errorCodes.slice().reverse();
    expect(renderTsClient(reversed)).toBe(ts);
    expect(renderTsClient(await loadIr())).not.toContain("ContractErrorCodes");

    const collision = structuredClone(ir);
    collision.errorCodes.push({
      name: "A1", code: "A1", category: "consumer", description: "", defaultHandling: "showMessage",
    });
    collision.errorCodes.push({
      name: "A_1", code: "A_1", category: "consumer", description: "", defaultHandling: "showMessage",
    });
    expect(() => renderTsClient(collision)).toThrow(/派生标识符冲突/);

    const invalid = structuredClone(ir);
    invalid.errorCodes.push({
      name: "bad", code: "ROLE-DENIED", category: "consumer", description: "", defaultHandling: "showMessage",
    });
    expect(() => renderTsClient(invalid)).toThrow(/SCREAMING_SNAKE_CASE/);

    const typeCollision = await extractWith(["ROLE_DENIED"]);
    typeCollision.types.push({
      name: "ContractErrorCodes", kind: "object",
      fields: [{ name: "id", gqlType: "String", isNonNull: true, isList: false, isScalar: true }],
    });
    typeCollision.operations[0].returnType = "ContractErrorCodes";
    expect(() => renderTsClient(typeCollision)).toThrow(/ContractErrorCodes/);
  });

  it("renders negative DTO/status gaps from exposureStatus", async () => {
    const ir = await loadIr();
    const clone = structuredClone(ir);
    clone.operations = clone.operations.filter((o) => o.field !== "risky");
    clone.exposureStatus = { risky: "unexposed", ping: "missing" };
    const doc = renderGraphQLApiDoc(clone);
    expect(doc).toContain("| `risky` | schema | 🔴 契约在未暴露 | /payment-logs |");
    expect(doc).toContain("| `ping` | schema（query） | 🔴 缺失 | — |");
  });
});
