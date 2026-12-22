// v4.10.170 (ADR154): ArkTS emitter / error-codes emitter / CLI tests.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  extractContractIR,
  renderArktsContract,
  renderArktsServerErrorCodes,
  ArktsEmitError,
  ARKTS_CODEGEN_GENERATOR,
  ARKTS_CODEGEN_VERSION,
  ARKTS_CONTRACT_FILES,
  TKWFSDK_EXPORTED_NAMES,
  type ContractIR,
  type ErrorCodesLike,
} from "./index";
import { runCli } from "../cli/tkwf-contract";

const fixture = (name: string): string =>
  fileURLToPath(new URL(`../../test-fixtures/parity/${name}`, import.meta.url));
const arktsFixture = (name: string): string =>
  fileURLToPath(new URL(`../../test-fixtures/arkts/${name}`, import.meta.url));

async function loadParityIr(): Promise<ContractIR> {
  return extractContractIR({
    schemaText: readFileSync(fixture("schema.graphql"), "utf8"),
    apiContract: JSON.parse(readFileSync(fixture("api-contract.json"), "utf8")),
    errorCodes: JSON.parse(readFileSync(fixture("error-codes.json"), "utf8")),
    config: JSON.parse(readFileSync(fixture("tkwf-codegen.json"), "utf8")),
  });
}

function baseIr(overrides: Partial<ContractIR> = {}): ContractIR {
  const ir: ContractIR = {
    irSchemaVersion: 1,
    schemaVersion: 1,
    contractHash: "sha256:contract",
    schemaHash: "sha256:schema",
    domain: "merchant",
    operations: [
      {
        field: "ping",
        kind: "query",
        service: "System",
        args: [],
        returnType: "String",
        returnIsList: false,
        returnIsNonNull: true,
        variableTypes: {},
      },
    ],
    types: [
      {
        name: "Item",
        kind: "object",
        fields: [
          { name: "id", gqlType: "Long", isNonNull: true, isList: false, isScalar: false },
        ],
      },
    ],
    enums: [{ name: "Status", values: ["ACTIVE", "DISABLED"] }],
    queryableEntities: [],
    errorCodes: [],
    manifest: {
      schemaVersion: 1,
      sourceHashes: { schema: "sha256:s", apiContract: "sha256:a", errorCodes: "sha256:e", config: "sha256:c" },
      operationCount: 1,
      typeCount: 1,
      enumCount: 1,
      queryableEntityCount: 0,
      errorCodeCount: 0,
      operationNames: ["ping"],
    },
  };
  return { ...ir, ...overrides };
}

function mutateIr(fn: (ir: ContractIR) => void): ContractIR {
  const ir = baseIr();
  fn(ir);
  return ir;
}

function expectEmitFailure(ir: ContractIR, fragments: string[]): ArktsEmitError {
  let caught: unknown = null;
  try {
    renderArktsContract(ir);
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(ArktsEmitError);
  const message = (caught as ArktsEmitError).message;
  expect(message).toContain("[tkwf-arkts]");
  expect(message).toContain("domain=");
  for (const f of fragments) expect(message).toContain(f);
  return caught as ArktsEmitError;
}

describe("ArkTS emitter (shared IR -> 9 contract files)", () => {
  it("renders parity IR deterministically with headers, mapping, inputs, services, query builders, API, manifest and barrel", async () => {
    const ir = await loadParityIr();
    const out = renderArktsContract(ir);
    expect(Object.keys(out).sort()).toEqual([...ARKTS_CONTRACT_FILES].sort());
    for (const name of ARKTS_CONTRACT_FILES) {
      const text = out[name];
      expect(text.startsWith(`// GENERATED — DO NOT EDIT. generator=${ARKTS_CODEGEN_GENERATOR} v${ARKTS_CODEGEN_VERSION} schemaHash=${ir.schemaHash}`)).toBe(true);
      expect(text).toContain(`// contractHash=${ir.contractHash} domain=${ir.domain}`);
      expect(text.endsWith("\n")).toBe(true);
      expect(text.endsWith("\n\n")).toBe(false);
      expect(text.includes("\r")).toBe(false);
    }
    expect(out["enums.ets"]).toContain("export enum PaymentLogStatus");
    expect(out["enums.ets"]).toContain("paymentLogStatusFromWire");
    expect(out["enums.ets"]).toContain("Pending = 'PENDING'");

    expect(out["models.ets"]).toContain("export class PaymentLog");
    expect(out["models.ets"]).toContain("readonly id: bigint;");
    expect(out["models.ets"]).toContain("readonly labels: Array<string | null> | null;");
    expect(out["models.ets"]).toContain("static fromJson(record: WireObject, path: string): PaymentLog");
    expect(out["models.ets"]).toContain("readBigInt(record['id'], path + '.id')");
    expect(out["models.ets"]).toContain("readArray<string | null>(record['labels']");

    expect(out["inputs.ets"]).toContain("export interface PaymentLogFilterInput");
    expect(out["inputs.ets"]).toContain("and?: Array<PaymentLogFilterInput> | null;");
    expect(out["inputs.ets"]).toContain("export function encodePaymentLogFilterInput");
    expect(out["inputs.ets"]).toContain("encodePaymentLogFilterInput(item, path + '.and'");
    expect(out["inputs.ets"]).toContain("if (value.eq !== undefined) {");
    expect(out["inputs.ets"]).toContain("out['eq'] = encodeDecimal(value.eq, path + '.eq');");
    expect(out["inputs.ets"]).not.toContain("from './inputs'");

    expect(out["operations.ets"]).toContain("TkwfOperationKind.Query");
    expect(out["operations.ets"]).toContain("TkwfOperationKind.Mutation");
    expect(out["operations.ets"]).toContain("static readonly loginByPassword: TkwfOperation");

    expect(out["services.ets"]).toContain("export class AuthService extends TkwfService");
    expect(out["services.ets"]).toContain("callOperationWithEncoder<LoginPayload>");
    expect(out["services.ets"]).toContain("callOperation<boolean>(");
    expect(out["services.ets"]).toContain("encodePaymentLogFilterInput(args.where, 'paymentLog' + '.where')");
    expect(out["services.ets"]).toContain("readNullableBoolean(data, 'risky')");

    expect(out["query_builders.ets"]).toContain("LongFieldOperators<ChannelConfigFields>");
    expect(out["query_builders.ets"]).toContain("DecimalFieldOperators<PaymentLogFields>");
    expect(out["query_builders.ets"]).toContain("EnumFieldOperators<PaymentLogFields, PaymentLogStatus>");
    expect(out["query_builders.ets"]).toContain("new EnumFieldOperators<PaymentLogFields, PaymentLogStatus>('status', this, paymentLogStatusToWire)");
    expect(out["query_builders.ets"]).toContain("extends QueryBuilderBase<ChannelConfig>");
    expect(out["query_builders.ets"]).toContain("paymentLogStatusToWire");

    expect(out["api.ets"]).toContain("export class MerchantApi");
    expect(out["api.ets"]).toContain("static fromHost(host: TkwfHost): MerchantApi");
    expect(out["api.ets"]).toContain("paymentLogQuery_(): PaymentLogQueryBuilder");

    expect(out["manifest.ets"]).toContain("static readonly generator: string = 'tkwf_arkts_codegen v0.1.0';");
    expect(out["manifest.ets"]).toContain("static readonly operationCount: number = 6;");
    expect(out["manifest.ets"]).toContain("static readonly typeCount: number = 18;");
    expect(out["manifest.ets"]).toContain("static readonly queryableEntityCount: number = 2;");
    expect(out["manifest.ets"]).toContain("'apiQuery:PaymentLog': 'paymentLogQuery_'");
    // v4.10.174 (ADR159): rest metadata as structured member (not re-exported; SDK export list unchanged)
    expect(out["manifest.ets"]).toContain("export interface TkwfRestOperationMeta {");
    expect(out["manifest.ets"]).toContain("static readonly restOperations: Record<string, TkwfRestOperationMeta> = {");
    expect(out["manifest.ets"]).toContain("'loginByPassword': {");
    expect(out["manifest.ets"]).toContain("method: 'POST',");
    expect(out["manifest.ets"]).toContain("moduleKey: 'AuthCenter',");
    expect(out["manifest.ets"]).toContain("source: 'Body'");
    expect(out["Index.ets"]).not.toContain("TkwfRestOperationMeta");

    expect(out["Index.ets"]).toContain("} from './enums';");
    expect(out["Index.ets"]).toContain("} from './inputs';");
    expect(out["Index.ets"]).toContain("export { TkwfOperations } from './operations';");
    expect(out["Index.ets"]).not.toContain("encodePaymentLogFilterInput");

    const second = renderArktsContract(ir);
    for (const name of ARKTS_CONTRACT_FILES) expect(second[name]).toBe(out[name]);
    const reordered: ContractIR = {
      ...ir,
      operations: [...ir.operations].reverse(),
      types: [...ir.types].reverse(),
      enums: [...ir.enums].reverse(),
      queryableEntities: [...ir.queryableEntities].reverse(),
    };
    expect(renderArktsContract(reordered)).toEqual(out);
  });

  const dmpIrPath = process.env.TKWF_DMP_MERCHANT_IR ?? "F:\\LoongBa_Git\\DMP-Lite\\.TKWF\\merchant\\contract.ir.json";
  const dmpIrExists = existsSync(dmpIrPath);
  if (!dmpIrExists) console.warn(`[emit-arkts.test] skip DMP real IR test: not found ${dmpIrPath}`);
  (dmpIrExists ? it : it.skip)("emits the DMP-Lite real merchant IR deterministically (IR-derived counts; normalizes legacy IR metadata in test copy)", () => {
    // DMP-Lite 消费方尚未 lockstep 重抽 IR（v1.5.x）；真实 IR 仍可能是 pre-v4.10.180 形态。
    // 本测试只验证 ArkTS emitter 对真实 DMP schema 结构的回归：在受控副本上补齐新元数据，
    // 不修改/依赖消费方仓库的未提交改动（MAJOR-1 闭环）。
    const rawIr = JSON.parse(readFileSync(dmpIrPath, "utf8")) as ContractIR;
    let ir = rawIr;
    if (rawIr.scalarWires === undefined) {
      const normalized = structuredClone(rawIr);
      normalized.scalarWires = {
        String: "string",
        ID: "string",
        UUID: "string",
        Url: "string",
        URL: "string",
        Int: "number",
        Float: "number",
        Byte: "number",
        Short: "number",
        Long: "bigint",
        Decimal: "decimal",
        DateTime: "date-time",
        LocalDate: "date",
        Boolean: "boolean",
        Any: "any",
        JSON: "any",
      };
      for (const entity of normalized.queryableEntities) {
        for (const field of entity.fields) {
          if (field.gqlType === "Decimal" && field.operatorFamily === "number") {
            field.operatorFamily = "decimal";
          }
        }
      }
      ir = normalized;
    }
    const out = renderArktsContract(ir);
    expect(Object.keys(out).sort()).toEqual([...ARKTS_CONTRACT_FILES].sort());
    // 基线漂移修复：计数从 IR 派生（manifest 口径：operationCount=operations,
    // typeCount=object+input types, enumCount=enums, queryableEntityCount=queryableEntities），不再硬编码。
    const expectedOperationCount = ir.operations.length;
    const expectedTypeCount = ir.types.filter((t) => t.kind === "object" || t.kind === "input").length;
    const expectedEnumCount = ir.enums.length;
    const expectedQueryableEntityCount = ir.queryableEntities.length;
    expect(out["manifest.ets"]).toContain(`static readonly operationCount: number = ${expectedOperationCount};`);
    expect(out["manifest.ets"]).toContain(`static readonly typeCount: number = ${expectedTypeCount};`);
    expect(out["manifest.ets"]).toContain(`static readonly enumCount: number = ${expectedEnumCount};`);
    expect(out["manifest.ets"]).toContain(`static readonly queryableEntityCount: number = ${expectedQueryableEntityCount};`);
    expect(out["manifest.ets"]).toContain("'operationMethod:StoreRankingView_aggregate': 'storeRankingViewAggregate'");
    expect(out["manifest.ets"]).toContain("'field:StringOperationFilterInput.in': 'in_'");
    expect(out["query_builders.ets"]).toContain("get id(): LongFieldOperators<StoreRankingViewFields>");
    expect(out["services.ets"]).toContain("storeRankingViewAggregate(");
    expect(out["inputs.ets"]).toContain("in_?:");
    expect(out["inputs.ets"]).toContain("out['in'] = value.in_;");
    expect(out["models.ets"]).toContain("readonly type_: string | null;");
    expect(out["models.ets"]).not.toContain("readonly toDto:");
    expect(renderArktsContract(ir)).toEqual(out);
  });

  it("keeps additive IR fields absent for parity IR (byte stable compatibility)", async () => {
    const ir = await loadParityIr();
    const text = JSON.stringify(ir);
    expect(text).not.toContain("nestedList");
    expect(text).not.toContain("oneOf");
    expect(text).not.toContain("implements");
    expect(text).not.toContain("unions");
  });

  it("v4.10.174: renders structured restOperations, optional subDomain fields, binding order, and empty {}", () => {
    const emptyManifest = renderArktsContract(baseIr())["manifest.ets"];
    expect(emptyManifest).toContain(
      "static readonly restOperations: Record<string, TkwfRestOperationMeta> = {};",
    );

    const ir = baseIr();
    ir.operations[0].rest = {
      method: "GET",
      route: "/items/{id}",
      moduleKey: "Items",
      moduleDefaultPrefix: "items",
      subDomain: "tenant",
      subDomainRoutePrefix: "t",
      exposed: true,
      bindings: [
        { name: "id", source: "Route", wireName: "id", isBodyWrapper: false },
        { name: "request", source: "Body", wireName: "request", isBodyWrapper: false },
      ],
    };
    const manifest = renderArktsContract(ir)["manifest.ets"];
    expect(manifest).toContain("'ping': {");
    expect(manifest).toContain("method: 'GET',");
    expect(manifest).toContain("route: '/items/{id}',");
    expect(manifest).toContain("subDomain: 'tenant',");
    expect(manifest).toContain("subDomainRoutePrefix: 't',");
    expect(manifest).toContain("        { name: 'id', source: 'Route', wireName: 'id', isBodyWrapper: false },");
    expect(manifest).toContain("        { name: 'request', source: 'Body', wireName: 'request', isBodyWrapper: false },");
    expect(manifest.indexOf("name: 'id', source: 'Route'")).toBeLessThan(
      manifest.indexOf("name: 'request', source: 'Body'"),
    );
  });

  it("escapes reserved type/member/operation names deterministically and records aliases (wire names unchanged)", () => {
    const ir = baseIr({
      types: [
        {
          name: "Error",
          kind: "object",
          fields: [
            { name: "type", gqlType: "String", isNonNull: false, isList: false, isScalar: true },
            { name: "in", gqlType: "String", isNonNull: true, isList: false, isScalar: true },
            { name: "fromJson", gqlType: "String", isNonNull: false, isList: false, isScalar: true },
          ],
        },
        {
          name: "WeirdInput",
          kind: "input",
          fields: [
            { name: "in", gqlType: "String", isNonNull: false, isList: false, isScalar: true },
            { name: "type", gqlType: "String", isNonNull: false, isList: false, isScalar: true },
          ],
        },
        {
          name: "Thing",
          kind: "object",
          fields: [
            { name: "id", gqlType: "Long", isNonNull: true, isList: false, isScalar: false },
            { name: "type", gqlType: "String", isNonNull: false, isList: false, isScalar: true },
          ],
        },
      ],
      enums: [{ name: "WeirdStatus", values: ["WE_CHAT_PAY", "IN", "Active"] }],
      operations: [
        {
          field: "StoreRankingView_aggregate",
          kind: "query",
          service: "StoreInfo",
          args: [
            { name: "from", gqlType: "DateTime", isNonNull: false, isList: false, variableType: "DateTime" },
            { name: "type", gqlType: "String", isNonNull: true, isList: false, variableType: "String!" },
          ],
          returnType: "Thing",
          returnIsList: false,
          returnIsNonNull: false,
          variableTypes: { from: "DateTime", type: "String!" },
        },
        {
          field: "class",
          kind: "mutation",
          service: "class",
          args: [{ name: "in", gqlType: "String", isNonNull: true, isList: false, variableType: "String!" }],
          returnType: "Boolean",
          returnIsList: false,
          returnIsNonNull: true,
          variableTypes: { in: "String!" },
        },
      ],
      queryableEntities: [
        {
          name: "Thing",
          resolverField: "thing",
          defaultFields: ["id", "type"],
          fields: [
            { name: "id", gqlType: "Long", operatorFamily: "number" },
            { name: "type", gqlType: "String", operatorFamily: "string" },
          ],
        },
      ],
    });
    const out = renderArktsContract(ir);
    const models = out["models.ets"];
    expect(models).toContain("export class ErrorModel {");
    expect(models).toContain("readonly type_: string | null;");
    expect(models).toContain("readonly in_: string;");
    expect(models).toContain("'type_': 'type'");
    expect(models).toContain("'in_': 'in'");
    expect(models).toContain("record['type']");
    expect(models).not.toContain("readonly fromJson:");
    const inputs = out["inputs.ets"];
    expect(inputs).toContain("in_?: string | null;");
    expect(inputs).toContain("out['in']");
    expect(inputs).toContain("out['type']");
    const enums = out["enums.ets"];
    expect(enums).toContain("export enum WeirdStatus");
    expect(enums).toContain("WeChatPay = 'WE_CHAT_PAY'");
    expect(enums).toContain("In = 'IN'");
    expect(enums).toContain("Active = 'Active'");
    const services = out["services.ets"];
    expect(services).toContain("export class ClassService extends TkwfService");
    expect(services).toContain("storeRankingViewAggregate(");
    expect(services).toContain("class_(");
    expect(services).toContain("args: Class_Args");
    expect(services).toContain("TkwfOperations.StoreRankingView_aggregate");
    expect(services).toContain("TkwfOperations.class_");
    expect(services).toContain("from?: string | null");
    expect(services).toContain("type_: string");
    expect(services).toContain("in_: string");
    const qb = out["query_builders.ets"];
    expect(qb).toContain("get type_(): StringFieldOperators<ThingFields>");
    expect(qb).toContain("new StringFieldOperators<ThingFields>('type', this)");
    const manifest = out["manifest.ets"];
    expect(manifest).toContain("'type:Error': 'ErrorModel'");
    expect(manifest).toContain("'field:Error.type': 'type_'");
    expect(manifest).toContain("'field:Error.in': 'in_'");
    expect(manifest).toContain("'operationMethod:StoreRankingView_aggregate': 'storeRankingViewAggregate'");
    expect(manifest).toContain("'operationConstant:class': 'class_'");
    expect(manifest).toContain("'arg:StoreRankingView_aggregate.type': 'type_'");
    expect(manifest).toContain("'arg:class.in': 'in_'");
    expect(manifest).toContain("'queryField:Thing.type': 'type_'");
  });

  it("escapes extra type names (class/TkwfHost/leading underscore) and normalizes get_user with Args from method name", () => {
    const ir = baseIr({
      types: [
        { name: "class", kind: "object", fields: [{ name: "id", gqlType: "Int", isNonNull: true, isList: false, isScalar: true }] },
        { name: "TkwfHost", kind: "object", fields: [{ name: "id", gqlType: "Int", isNonNull: true, isList: false, isScalar: true }] },
        { name: "_Hidden", kind: "object", fields: [{ name: "id", gqlType: "Int", isNonNull: true, isList: false, isScalar: true }] },
      ],
      operations: [
        {
          field: "get_user",
          kind: "query",
          service: "class",
          args: [{ name: "id", gqlType: "Int", isNonNull: true, isList: false, variableType: "Int!" }],
          returnType: "class",
          returnIsList: false,
          returnIsNonNull: true,
          variableTypes: { id: "Int!" },
        },
      ],
      queryableEntities: [],
    });
    const out = renderArktsContract(ir);
    const models = out["models.ets"];
    expect(models).toContain("export class classModel {");
    expect(models).toContain("export class TkwfHostModel {");
    expect(models).toContain("export class x_HiddenModel {");
    const services = out["services.ets"];
    expect(services).toContain("export class ClassService extends TkwfService");
    expect(services).toContain("getUser(");
    expect(services).toContain("args: GetUserArgs");
    expect(services).toContain("TkwfOperations.get_user");
    const manifest = out["manifest.ets"];
    expect(manifest).toContain("'type:class': 'classModel'");
    expect(manifest).toContain("'type:TkwfHost': 'TkwfHostModel'");
    expect(manifest).toContain("'type:_Hidden': 'x_HiddenModel'");
    expect(manifest).toContain("'operationMethod:get_user': 'getUser'");
  });

  it("supports config.scalars overrides (built-in + custom tokens) across readers/encoders/operators", () => {
    const ir = baseIr({
      scalars: { Long: "number", CustomCode: "bigint" },
      types: [
        {
          name: "Thing",
          kind: "object",
          fields: [
            { name: "id", gqlType: "Long", isNonNull: true, isList: false, isScalar: false },
            { name: "amount", gqlType: "Decimal", isNonNull: true, isList: false, isScalar: true },
            { name: "code", gqlType: "CustomCode", isNonNull: false, isList: false, isScalar: false },
          ],
        },
        {
          name: "ThingInput",
          kind: "input",
          fields: [
            { name: "id", gqlType: "Long", isNonNull: true, isList: false, isScalar: false },
            { name: "amount", gqlType: "Decimal", isNonNull: true, isList: false, isScalar: true },
            { name: "code", gqlType: "CustomCode", isNonNull: false, isList: false, isScalar: false },
          ],
        },
      ],
      operations: [
        {
          field: "thing",
          kind: "query",
          service: "Thing",
          args: [{ name: "input", gqlType: "ThingInput", isNonNull: false, isList: false, variableType: "ThingInput" }],
          returnType: "Thing",
          returnIsList: false,
          returnIsNonNull: true,
          variableTypes: { input: "ThingInput" },
        },
      ],
      queryableEntities: [
        {
          name: "Thing",
          resolverField: "thing",
          defaultFields: ["id", "amount"],
          fields: [
            { name: "id", gqlType: "Long", operatorFamily: "number" },
            { name: "amount", gqlType: "Decimal", operatorFamily: "decimal" },
          ],
        },
      ],
    });
    const out = renderArktsContract(ir);
    expect(out["models.ets"]).toContain("readonly id: number;");
    expect(out["models.ets"]).toContain("readNumber(record['id']");
    expect(out["models.ets"]).toContain("readonly amount: string;");
    expect(out["models.ets"]).toContain("readDecimal(record['amount']");
    expect(out["models.ets"]).toContain("readonly code: bigint | null;");
    expect(out["models.ets"]).toContain("readNullableBigInt(record['code']");
    expect(out["inputs.ets"]).toContain("id: number;");
    expect(out["inputs.ets"]).toContain("amount: string;");
    expect(out["inputs.ets"]).toContain("code?: bigint | null;");
    expect(out["query_builders.ets"]).toContain("get id(): NumberFieldOperators<ThingFields>");
    expect(out["query_builders.ets"]).toContain("get amount(): DecimalFieldOperators<ThingFields>");
    expect(out["query_builders.ets"]).not.toContain("LongFieldOperators");
  });

  it("rejects config.scalars.Decimal non-string and scalarWires/operatorFamily mismatch", () => {
    expectEmitFailure(
      mutateIr((ir) => { (ir as { scalars?: Record<string, string> }).scalars = { Decimal: "number" }; }),
      ["config.scalars", "Decimal", "string"],
    );
    expectEmitFailure(
      mutateIr((ir) => {
        ir.types[0].fields.push({ name: "amount", gqlType: "Decimal", isNonNull: true, isList: false, isScalar: true });
        ir.queryableEntities = [{
          name: "Item",
          resolverField: "items",
          defaultFields: ["amount"],
          fields: [{ name: "amount", gqlType: "Decimal", operatorFamily: "number" }],
        }];
      }),
      ["operatorFamily", "amount", "scalarWires"],
    );
    expectEmitFailure(
      mutateIr((ir) => {
        ir.scalarWires = {
          String: "string", ID: "string", UUID: "string", Url: "string", URL: "string",
          Int: "number", Float: "number", Byte: "number", Short: "number",
          Long: "bigint", Decimal: "float" as never, DateTime: "date-time", LocalDate: "date",
          Boolean: "boolean", Any: "any", JSON: "any",
        };
      }),
      ["scalarWires.Decimal"],
    );
  });

  it("renders all list nullability combinations, Any, and toJson encoders", () => {
    const ir = baseIr({
      types: [
        {
          name: "Lists",
          kind: "object",
          fields: [
            { name: "a", gqlType: "String", isNonNull: false, isList: true, isScalar: true },
            { name: "b", gqlType: "String", isNonNull: false, isList: true, listElemNonNull: true, isScalar: true },
            { name: "c", gqlType: "String", isNonNull: true, isList: true, isScalar: true },
            { name: "d", gqlType: "String", isNonNull: true, isList: true, listElemNonNull: true, isScalar: true },
            { name: "anyValue", gqlType: "Any", isNonNull: true, isList: false, isScalar: false },
            { name: "decimals", gqlType: "Decimal", isNonNull: true, isList: true, listElemNonNull: true, isScalar: true },
          ],
        },
      ],
    });
    const out = renderArktsContract(ir);
    const m = out["models.ets"];
    expect(m).toContain("readonly a: Array<string | null> | null;");
    expect(m).toContain("readonly b: Array<string> | null;");
    expect(m).toContain("readonly c: Array<string | null>;");
    expect(m).toContain("readonly d: Array<string>;");
    expect(m).toContain("readonly anyValue: Object | null;");
    expect(m).toContain("readonly decimals: Array<string>;");
    expect(m).toContain("readArray<string | null>(record['a']");
    expect(m).toContain("readArray<string>(record['b']");
    expect(m).toContain("readAnyJson(record['anyValue']");
    expect(m).toContain("encodeAnyJson(this.anyValue, 'Lists.anyValue')");
    expect(m).toContain("encodeDecimal(item, 'Lists.decimals' + '[]')");
  });

  it("fails loud with domain/operation/type/field + evidence for F1-F12", () => {
    expectEmitFailure(mutateIr((ir) => { (ir as { irSchemaVersion: number }).irSchemaVersion = 2; }), ["irSchemaVersion"]);
    expectEmitFailure(mutateIr((ir) => { (ir as { domain: string }).domain = " "; }), ["domain"]);
    expectEmitFailure(mutateIr((ir) => { (ir as { unions?: string[] }).unions = ["SearchResult"]; }), ["union", "SearchResult"]);
    expectEmitFailure(mutateIr((ir) => { ir.types.push({ name: "Node", kind: "interface", fields: [] }); }), ["interface", "Node"]);
    expectEmitFailure(mutateIr((ir) => { ir.types.push({ name: "Evt", kind: "object", fields: [], implements: ["Node"] }); }), ["implements", "Evt"]);
    expectEmitFailure(mutateIr((ir) => { ir.types.push({ name: "ChoiceInput", kind: "input", fields: [], oneOf: true }); }), ["@OneOf", "ChoiceInput"]);
    expectEmitFailure(mutateIr((ir) => { ir.types[0].fields.push({ name: "matrix", gqlType: "Int", isNonNull: false, isList: true, isScalar: true, nestedList: true }); }), ["嵌套列表", "matrix"]);
    expectEmitFailure(mutateIr((ir) => { ir.types[0].fields.push({ name: "bad", gqlType: "Int", isNonNull: false, isList: false, isScalar: true, listElemNonNull: true }); }), ["listElemNonNull", "bad"]);
    expectEmitFailure(mutateIr((ir) => { (ir.types[0].fields[0] as { listElemNonNull: unknown }).listElemNonNull = "yes"; }), ["listElemNonNull"]);
    expectEmitFailure(mutateIr((ir) => { ir.types[0].fields[0].gqlType = "UnknownScalar"; }), ["未知", "UnknownScalar"]);
    expectEmitFailure(mutateIr((ir) => { ir.types.push({ name: "InputOnly", kind: "input", fields: [] }); (ir.operations[0] as { args: Array<{ name: string; gqlType: string; isNonNull: boolean; isList: boolean; variableType: string }> }).args = [{ name: "x", gqlType: "InputOnly", isNonNull: true, isList: false, variableType: "InputOnly!" }]; (ir.operations[0] as { returnType: string }).returnType = "InputOnly"; }), ["输出位置引用", "InputOnly"]);
    expectEmitFailure(mutateIr((ir) => { ir.types.push({ name: "BadInput", kind: "input", fields: [{ name: "ref", gqlType: "Item", isNonNull: true, isList: false, isScalar: false }] }); }), ["输入位置引用", "Item"]);
    expectEmitFailure(mutateIr((ir) => { ir.enums[0].values = ["OK", "OK"]; }), ["重复", "Status"]);
    expectEmitFailure(mutateIr((ir) => { (ir.enums[0] as { values: unknown[] }).values = [1]; }), ["枚举成员", "Status"]);
    expectEmitFailure(mutateIr((ir) => { (ir.enums[0] as { values: unknown[] }).values = []; }), ["枚举成员为空", "Status"]);
    expectEmitFailure(mutateIr((ir) => { (ir.operations[0] as { service: string }).service = " "; }), ["service", "ping"]);
    expectEmitFailure(mutateIr((ir) => { ir.operations.push({ ...ir.operations[0] }); }), ["重复操作名", "ping"]);
    expectEmitFailure(mutateIr((ir) => { ir.types.push({ ...ir.types[0] }); }), ["同名类型冲突", "Item"]);
    expectEmitFailure(mutateIr((ir) => { (ir as { scalars?: Record<string, string> }).scalars = { Decimal: "Date" }; }), ["config.scalars", "Decimal"]);
    expectEmitFailure(mutateIr((ir) => { (ir as { scalars?: Record<string, string> }).scalars = { Status: "string" }; }), ["config.scalars", "Status"]);
    expectEmitFailure(mutateIr((ir) => { (ir.types[0] as { implements?: unknown }).implements = "Node"; }), ["implements", "Item"]);
    expectEmitFailure(mutateIr((ir) => { (ir.types[0].fields[0] as { isList: unknown }).isList = "yes"; }), ["isList", "id"]);
    expectEmitFailure(mutateIr((ir) => { (ir.operations[0] as { nestedList?: boolean }).nestedList = true; }), ["嵌套列表", "ping"]);
    expectEmitFailure(mutateIr((ir) => {
      ir.operations = [
        { ...ir.operations[0], field: "foo", service: "Foo" },
        { ...ir.operations[0], field: "foo_", service: "foo" },
      ];
      ir.types.push({ name: "FooService", kind: "object", fields: [] });
    }), ["顶层名冲突", "FooService"]);
    expectEmitFailure(mutateIr((ir) => {
      ir.queryableEntities = [{ name: "Item", resolverField: "items", defaultFields: ["toDto"], fields: [{ name: "id", gqlType: "Long", operatorFamily: "number" }] }];
    }), ["defaultFields", "toDto"]);
    expectEmitFailure(mutateIr((ir) => {
      ir.queryableEntities = [{ name: "Item", resolverField: "items", defaultFields: ["id"], fields: [{ name: "id", gqlType: "Long", operatorFamily: "string" }] }];
    }), ["operatorFamily", "id"]);
    expectEmitFailure(mutateIr((ir) => {
      ir.queryableEntities = [{ name: "Missing", resolverField: "missing", defaultFields: ["id"], fields: [{ name: "id", gqlType: "Long", operatorFamily: "number" }] }];
    }), ["可查询实体", "Missing"]);
    expectEmitFailure(mutateIr((ir) => {
      ir.types[0].fields.push({ name: "toDto", gqlType: "String", isNonNull: true, isList: false, isScalar: true });
      ir.queryableEntities = [{ name: "Item", resolverField: "items", defaultFields: ["id"], fields: [{ name: "toDto", gqlType: "String", operatorFamily: "string" }] }];
    }), ["可查询字段", "toDto"]);
  });

  it("extracts additive parser fields only when present and rejects multiple connection candidates", async () => {
    const extendedSchema = `
      type Query {
        items: [Item!]!
        logs: [Log!]!
        thing(id: ID!): Item
      }
      type Item { id: ID! matrix: [[Int!]!] }
      input Choice @oneOf { a: String b: Int }
      interface Node { id: ID! }
      type Log implements Node { id: ID! }
      union Search = Item | Log
    `;
    const apiContract = {
      schemaVersion: 2,
      sourceHash: "sha256:x",
      domain: "merchant",
      controllers: [{ name: "ItemController", methods: [
        { name: "Items", graphqlField: "items", isExposed: true, exposeGraphQL: true, restMethod: "", restRoute: "" },
        { name: "Logs", graphqlField: "logs", isExposed: true, exposeGraphQL: true, restMethod: "", restRoute: "" },
        { name: "Thing", graphqlField: "thing", isExposed: true, exposeGraphQL: true, restMethod: "", restRoute: "" },
      ] }],
    };
    const errorCodes = { schemaVersion: 2, codes: [{ name: "NotFound", code: "NOT_FOUND" }] };
    const ir = await extractContractIR({
      schemaText: extendedSchema,
      apiContract,
      errorCodes,
      config: {},
    } as never);
    expect(ir.unions).toEqual(["Search"]);
    expect(ir.types.find((t) => t.name === "Choice")?.oneOf).toBe(true);
    expect(ir.types.find((t) => t.name === "Log")?.implements).toEqual(["Node"]);
    expect(ir.types.find((t) => t.name === "Node")?.kind).toBe("interface");
    expect(ir.types.find((t) => t.name === "Item")?.fields.find((f) => f.name === "matrix")?.nestedList).toBe(true);
    expectEmitFailure(ir, ["union", "Search"]);

    const multiSchema = `
      type Query { a: ItemConnection b: ItemConnection }
      type Item { id: ID! }
      type ItemConnection { nodes: [Item!]! }
      input ItemFilterInput { id: ID }
    `;
    await expect(extractContractIR({
      schemaText: multiSchema,
      apiContract: { schemaVersion: 2, sourceHash: "sha256:x", domain: "merchant", controllers: [{ name: "ItemController", methods: [
        { name: "A", graphqlField: "a", isExposed: true, exposeGraphQL: true, restMethod: "", restRoute: "" },
        { name: "B", graphqlField: "b", isExposed: true, exposeGraphQL: true, restMethod: "", restRoute: "" },
      ] }] },
      errorCodes: { schemaVersion: 2, codes: [{ name: "NotFound", code: "NOT_FOUND" }] },
      config: {},
    } as never)).rejects.toThrow(/多个返回 ItemConnection/);
  });

  it("errors when both service classes normalize to the same class name and when Args collides", () => {
    expectEmitFailure(mutateIr((ir) => {
      ir.operations.push({
        field: "class",
        kind: "query",
        service: "Foo",
        args: [],
        returnType: "String",
        returnIsList: false,
        returnIsNonNull: true,
        variableTypes: {},
      });
      ir.operations.push({
        field: "class_",
        kind: "query",
        service: "foo",
        args: [],
        returnType: "String",
        returnIsList: false,
        returnIsNonNull: true,
        variableTypes: {},
      });
    }), ["FooService"]);
    expectEmitFailure(mutateIr((ir) => {
      ir.types.push({ name: "PingArgs", kind: "object", fields: [] });
      (ir.operations[0] as { args: Array<{ name: string; gqlType: string; isNonNull: boolean; isList: boolean; variableType: string }> }).args = [
        { name: "x", gqlType: "String", isNonNull: true, isList: false, variableType: "String!" },
      ];
    }), ["PingArgs"]);
  });

  it("renders TkwfContractErrorCodes only when config.errorCodes present, ASCII sorted, and fails loud on invalid/collision/reserved", () => {
    const withCodes = (codes: string[]): ContractIR => {
      const ir = baseIr();
      ir.errorCodes = codes.map((code) => ({
        name: code,
        code,
        category: "consumer",
        description: "open business code",
        defaultHandling: "showMessage",
      }));
      return ir;
    };
    const out = renderArktsContract(withCodes(["ROLE_DENIED", "ACCOUNT_FROZEN"]));
    const manifest = out["manifest.ets"];
    expect(manifest).toContain("/** Consumer-declared open business error codes (config.errorCodes). */");
    expect(manifest).toContain("export class TkwfContractErrorCodes {");
    expect(manifest).toContain("  static readonly accountFrozen: string = 'ACCOUNT_FROZEN';");
    expect(manifest).toContain("  static readonly roleDenied: string = 'ROLE_DENIED';");
    expect(manifest).toContain("  static readonly all: Array<string> = [\n    'ACCOUNT_FROZEN',\n    'ROLE_DENIED',\n  ];");
    expect(out["Index.ets"]).toContain("export { TkwfContractManifest, TkwfContractErrorCodes } from './manifest';");
    expect(renderArktsContract(withCodes(["ACCOUNT_FROZEN", "ROLE_DENIED"]))).toEqual(out);

    const baseOut = renderArktsContract(baseIr());
    expect(baseOut["manifest.ets"]).not.toContain("TkwfContractErrorCodes");
    expect(baseOut["Index.ets"]).toContain("export { TkwfContractManifest } from './manifest';");

    const bads: Array<[string[], RegExp]> = [
      [["ROLE-DENIED"], /SCREAMING_SNAKE_CASE/],
      [["ROLE_DENIED", "ROLE_DENIED"], /重复/],
      [["A1", "A_1"], /派生成员名冲突/],
      [["CLASS"], /保留字或固定成员/],
      [["ALL"], /保留字或固定成员/],
      [["CONSTRUCTOR"], /保留字或固定成员/],
      [["PROTOTYPE"], /保留字或固定成员/],
      [["NAME"], /保留字或固定成员/],
      [["LENGTH"], /保留字或固定成员/],
      [["CALLER"], /保留字或固定成员/],
      [["ARGUMENTS"], /保留字或固定成员/],
      [["TO_STRING"], /保留字或固定成员/],
      [["VALUE_OF"], /保留字或固定成员/],
      [["APPLY"], /保留字或固定成员/],
      [["BIND"], /保留字或固定成员/],
      [["CALL"], /保留字或固定成员/],
      [["HAS_OWN_PROPERTY"], /保留字或固定成员/],
      [["SERVER_CODE_MAP"], /保留字或固定成员/],
    ];
    for (const [codes, pattern] of bads) {
      expect(() => renderArktsContract(withCodes(codes))).toThrow(ArktsEmitError);
      expect(() => renderArktsContract(withCodes(codes))).toThrow(pattern);
    }

    // Consumer-code branch must be compilable: strict TS validation of the generated manifest.
    const tmp = mkdtempSync(join(tmpdir(), "tkwf-arkts-open-codes-"));
    try {
      const manifestPath = join(tmp, "manifest.ts");
      writeFileSync(manifestPath, manifest, "utf8");
      const tscBin = fileURLToPath(new URL("../../node_modules/typescript/bin/tsc", import.meta.url));
      const result = spawnSync(
        process.execPath,
        [tscBin, "--ignoreConfig", "--noEmit", "--strict", "--skipLibCheck", "--target", "ES2022", manifestPath],
        { encoding: "utf8" },
      );
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }

    const topCollision = withCodes(["ROLE_DENIED"]);
    topCollision.types.push({
      name: "TkwfContractErrorCodes",
      kind: "object",
      fields: [{ name: "id", gqlType: "String", isNonNull: true, isList: false, isScalar: true }],
    });
    topCollision.operations[0].returnType = "TkwfContractErrorCodes";
    expect(() => renderArktsContract(topCollision)).toThrow(/TkwfContractErrorCodes/);
  });

  it("uses executable SDK export name fixture for constants anti-drift", () => {
    const expected = JSON.parse(readFileSync(arktsFixture("tkwf-sdk-exports.json"), "utf8")) as string[];
    expect([...new Set(TKWFSDK_EXPORTED_NAMES)].length).toBe(TKWFSDK_EXPORTED_NAMES.length);
    expect([...TKWFSDK_EXPORTED_NAMES].sort()).toEqual([...expected].sort());
  });
});

describe("ArkTS error-codes emitter", () => {
  const official = (): ErrorCodesLike => JSON.parse(readFileSync(fixture("error-codes.json"), "utf8")) as ErrorCodesLike;

  it("generates server error code constants, all list and serverCodeMap excluding clientOnly", () => {
    const codes = official();
    const text = renderArktsServerErrorCodes(codes);
    expect(text).toContain(`// GENERATED — DO NOT EDIT. generator=${ARKTS_CODEGEN_GENERATOR} v${ARKTS_CODEGEN_VERSION} codeCount=${codes.codes.length}`);
    expect(text).toContain("export class TkwfServerErrorCodes {");
    expect(text).toContain("static readonly authRequired: string = 'AUTH_REQUIRED';");
    const mapPart = text.slice(text.indexOf("static readonly serverCodeMap"));
    expect(mapPart).not.toContain("NETWORK_ERROR");
    expect(text.slice(0, text.indexOf("static readonly serverCodeMap"))).toContain("'NETWORK_ERROR'");
    expect(text).toContain("static readonly all: Array<string> = [");
  });

  it("fails loud for invalid error-codes input", () => {
    const bads: Array<[ErrorCodesLike, RegExp]> = [
      [{ schemaVersion: 2, codes: [] }, /codes 为空/],
      [{ schemaVersion: 1, codes: [{ name: "NotFound", code: "NOT_FOUND" }] }, /schemaVersion/],
      [{ schemaVersion: 2, codes: [{ name: "NotFound", code: "not_found" }] }, /UPPER_SNAKE_CASE/],
      [{ schemaVersion: 2, codes: [{ name: "NotFound", code: "NOT_FOUND" }, { name: "NotFound", code: "OTHER" }] }, /重复 name/],
      [{ schemaVersion: 2, codes: [{ name: "NotFound", code: "NOT_FOUND" }, { name: "Other", code: "NOT_FOUND" }] }, /重复 code/],
      [{ schemaVersion: 2, codes: [{ name: "class", code: "CLASS" }] }, /合法标识符|保留/],
      [{ schemaVersion: 2, codes: [{ name: "All", code: "ALL" }] }, /固定成员/],
      [{ schemaVersion: 2, codes: [{ name: "ServerCodeMap", code: "SERVER_CODE_MAP" }] }, /固定成员/],
      [{ schemaVersion: 2, codes: [{ name: "Constructor", code: "CONSTRUCTOR" }] }, /固定成员/],
      [{ schemaVersion: 2, codes: [{ name: "ToString", code: "TO_STRING" }] }, /固定成员/],
    ];
    for (const [input, pattern] of bads) {
      expect(() => renderArktsServerErrorCodes(input)).toThrow(ArktsEmitError);
      expect(() => renderArktsServerErrorCodes(input)).toThrow(pattern);
    }
  });
});

describe("tkwf-contract ArkTS CLI (emit-arkts / emit-arkts-error-codes)", () => {
  let root: string;
  let logSpy: ReturnType<typeof vi.spyOn>;

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "tkwf-arkts-"));
    logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterAll(() => {
    logSpy.mockRestore();
    rmSync(root, { recursive: true, force: true });
  });

  it("writes 9 files, passes --check, detects drift/missing/extra, cleans stale owned files and rejects foreign .ets", async () => {
    const irPath = join(root, "contract.ir.json");
    const outDir = join(root, "contract");
    writeFileSync(irPath, JSON.stringify(baseIr()), "utf8");

    await expect(runCli(["emit-arkts", "--ir", irPath, "--out", outDir, "--check"])).rejects.toThrow(/输出目录不存在/);
    await runCli(["emit-arkts", "--ir", irPath, "--out", outDir]);
    expect(ARKTS_CONTRACT_FILES.every((f) => existsSync(join(outDir, f)))).toBe(true);
    await expect(runCli(["emit-arkts", "--ir", irPath, "--out", outDir, "--check"])).resolves.toBeUndefined();

    const modelsPath = join(outDir, "models.ets");
    const original = readFileSync(modelsPath, "utf8");
    writeFileSync(modelsPath, original + "\n// drift\n", "utf8");
    await expect(runCli(["emit-arkts", "--ir", irPath, "--out", outDir, "--check"])).rejects.toThrow(/漂移 models\.ets/);
    writeFileSync(modelsPath, original, "utf8");

    writeFileSync(join(outDir, "extra.ets"), "// extra\n", "utf8");
    await expect(runCli(["emit-arkts", "--ir", irPath, "--out", outDir, "--check"])).rejects.toThrow(/多余文件 extra\.ets/);
    rmSync(join(outDir, "extra.ets"));

    const stale = join(outDir, "stale.ets");
    writeFileSync(stale, "// GENERATED — DO NOT EDIT. generator=tkwf_arkts_codegen v0.0.0\n", "utf8");
    await runCli(["emit-arkts", "--ir", irPath, "--out", outDir]);
    expect(existsSync(stale)).toBe(false);

    const foreign = join(outDir, "foreign.ets");
    writeFileSync(foreign, "export class Foreign {}\n", "utf8");
    const beforeForeignFailure = readFileSync(modelsPath, "utf8");
    await expect(runCli(["emit-arkts", "--ir", irPath, "--out", outDir])).rejects.toThrow(/保留非本生成器生成的文件/);
    expect(existsSync(foreign)).toBe(true);
    expect(readFileSync(modelsPath, "utf8")).toBe(beforeForeignFailure);
    rmSync(foreign);

    const fileOut = join(root, "not-a-dir.txt");
    writeFileSync(fileOut, "x", "utf8");
    await expect(runCli(["emit-arkts", "--ir", irPath, "--out", fileOut])).rejects.toThrow(/不是目录/);
    await expect(runCli(["emit-arkts", "--ir", irPath, "--out", outDir, "--config", "x.json"])).rejects.toThrow(/不支持选项 --config/);
    await expect(runCli(["emit-arkts", "--ir", irPath, "--ir", irPath, "--out", outDir])).rejects.toThrow(/重复选项.*--ir/);
    await expect(runCli(["emit-arkts", "--out", outDir])).rejects.toThrow(/缺少必填选项 --ir/);
    await expect(runCli(["emit-arkts", "--ir", join(root, "missing.json"), "--out", outDir])).rejects.toThrow(/不存在/);
  });

  it("emits error codes + --check positive/negative and rejects missing options", async () => {
    const ecPath = fixture("error-codes.json");
    const outPath = join(root, "generated", "server_error_codes.ets");
    await expect(runCli(["emit-arkts-error-codes", "--error-codes", ecPath, "--out", outPath, "--check"])).rejects.toThrow(/产物不存在/);
    await runCli(["emit-arkts-error-codes", "--error-codes", ecPath, "--out", outPath]);
    await expect(runCli(["emit-arkts-error-codes", "--error-codes", ecPath, "--out", outPath, "--check"])).resolves.toBeUndefined();
    const original = readFileSync(outPath, "utf8");
    writeFileSync(outPath, original + "// drift\n", "utf8");
    await expect(runCli(["emit-arkts-error-codes", "--error-codes", ecPath, "--out", outPath, "--check"])).rejects.toThrow(/--check 失败/);
    await expect(runCli(["emit-arkts-error-codes", "--error-codes", ecPath])).rejects.toThrow(/缺少必填选项 --out/);
    await expect(runCli(["unknown-cmd"])).rejects.toThrow(/用法/);
  });
});
