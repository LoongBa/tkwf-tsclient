// v4.10.169 (ADR150 / S1.3): IR → ts-client.g.ts / GraphQL_Api.md 发射器测试
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { extractContractIR, renderTsClient, renderGraphQLApiDoc } from "./index";
import type { ContractIR } from "./extract";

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
    expect(ts).toContain('import type { ChainablePromise } from "@tkwf/tsclient";');
    expect(ts).toContain("export const Query = {");
    expect(ts).toContain("export const Mutation = {");
    expect(ts).toContain("export const operationSelection = {");
    expect(ts).toContain("export const operationKinds:");
    expect(ts).toContain("export const operationVariableTypes:");

    // 服务名来自 api-contract 权威 controller Name（去 Controller 后缀），不是前缀启发式
    expect(ts).toContain("export interface SystemService {");
    expect(ts).toContain("export interface PaymentLogQueryService {");
    expect(ts).toContain("export interface AuthService {");
    expect(ts).toContain("ping(args?: Record<string, unknown>): ChainablePromise<boolean>;");
    expect(ts).toContain("paymentLog(args?: PaymentLogArgs): ChainablePromise<PaymentLogConnection>;");
    expect(ts).toContain("listPaymentLogs(args?: ListPaymentLogsArgs): ChainablePromise<PaymentLog[]>;");
    expect(ts).toContain("loginByPassword(args?: Record<string, unknown>): ChainablePromise<LoginPayload>;");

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
    expect(ts).toContain('return ["id", "amount", "paymentTime", "status", "remark", "tags"];');
    expect(ts).toContain('registerQueryBuilder("PaymentLog"');

    // S1 审核 MAJOR-1: resolverField 显式来自 IR（非常规名 getChannelConfigs ≠ camelCase(ChannelConfig)）
    expect(ts).toContain("export interface ChannelConfigService {");
    expect(ts).toContain("getChannelConfigs(args?: GetChannelConfigsArgs): ChainablePromise<ChannelConfigConnection>;");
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
    expect(ts).toContain("listA(args?: Record<string, unknown>): ChainablePromise<string[]>;");
    expect(ts).toContain("listB(args?: Record<string, unknown>): ChainablePromise<Array<string | null>>;");
    expect(ts).toContain("listC(args?: Record<string, unknown>): ChainablePromise<string[]>;");
    expect(ts).toContain("node(args?: Record<string, unknown>): ChainablePromise<Node>;");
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
