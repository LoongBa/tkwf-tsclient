// v4.10.184: scalar registry completeness + VEntity auto grouping + real-schema e2e regression tests.
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { extractContractIR, renderTsClient, renderArktsContract } from "./index";
import { runCli } from "../cli/tkwf-contract";
import type { ContractIR } from "./extract";

const fixture = (name: string): string =>
  fileURLToPath(new URL(`../../test-fixtures/${name}`, import.meta.url));

const ERROR_CODES = {
  schemaVersion: 2,
  sourceHash: "sha256:y",
  codes: [
    { name: "ValidationError", code: "VALIDATION_ERROR", category: "validation", description: "d", defaultHandling: "showMessage" },
  ],
};

const EMPTY_API_CONTRACT = {
  schemaVersion: 2,
  sourceHash: "sha256:x",
  domain: "test",
  controllers: [{ name: "DummyController", methods: [] }],
};

async function loadRealSchemaIr(): Promise<ContractIR> {
  return extractContractIR({
    schemaText: readFileSync(fixture("real-schema/edu-unsignedbyte.graphql"), "utf8"),
    apiContract: JSON.parse(readFileSync(fixture("real-schema/edu-unsignedbyte.api-contract.json"), "utf8")),
    errorCodes: JSON.parse(readFileSync(fixture("real-schema/edu-unsignedbyte.error-codes.json"), "utf8")),
    config: JSON.parse(readFileSync(fixture("real-schema/edu-unsignedbyte.tkwf-codegen.json"), "utf8")),
  });
}

describe("v4.10.184 scalar registry + real schema (C1/C2/C3/C8)", () => {
  it("maps UnsignedByte to TS number / wire number; Any/Url fields are scalars and enter selection", async () => {
    const ir = await loadRealSchemaIr();
    expect(ir.scalarWires?.UnsignedByte).toBe("number");
    expect(ir.scalarWires?.Byte).toBe("number");
    expect(ir.scalarWires?.Short).toBe("number");
    expect(ir.scalarWires?.Long).toBe("bigint");

    const input = ir.types.find((t) => t.name === "ImportQuestionsReqDtoInput")!;
    const file = input.fields.find((f) => f.name === "file")!;
    expect(file).toMatchObject({ gqlType: "UnsignedByte", isList: true, listElemNonNull: true, isScalar: true });
    expect(input.fields.find((f) => f.name === "payload")?.isScalar).toBe(true);
    expect(input.fields.find((f) => f.name === "sourceUrl")?.isScalar).toBe(true);

    const result = ir.types.find((t) => t.name === "ImportQuestionsResult")!;
    expect(result.fields.find((f) => f.name === "bytes")?.isScalar).toBe(true);
    expect(result.fields.find((f) => f.name === "meta")?.isScalar).toBe(true);

    const op = ir.operations.find((o) => o.field === "importQuestions")!;
    expect(op.selection).toContain("bytes");
    expect(op.selection).toContain("meta");
    expect(op.service).toBe("QuestionImport");

    const ts = renderTsClient(ir);
    expect(ts).toContain("file: Array<number> | null;");
    expect(ts).toContain("bytes: Array<number> | null;");
    expect(ts).toContain("payload: unknown | null;");
    expect(ts).toContain("sourceUrl: string | null;");
    expect(ts).toContain("input: ImportQuestionsReqDtoInput;");
    expect(ts).not.toContain("UnsignedByte");

    const arkts = renderArktsContract(ir);
    expect(arkts["models.ets"]).toContain("readonly bytes: Array<number> | null;");
    expect(arkts["models.ets"]).toContain("readInt(item, itemPath)");
    expect(arkts["inputs.ets"]).toContain("Array<number>");
    expect(Object.keys(arkts).length).toBeGreaterThan(0);
  });

  it("fails loud on declared scalar missing from default map AND config.scalars; allows explicit config.scalars", async () => {
    const schema = `
      scalar Mystery
      type Query { thing: Thing }
      type Thing { secret: Mystery }
    `;
    const base = {
      schemaText: schema,
      apiContract: EMPTY_API_CONTRACT,
      errorCodes: ERROR_CODES,
    };
    await expect(extractContractIR({ ...base, config: { groupOverrides: { thing: "S" } } }))
      .rejects.toThrow(/schema 标量 'Mystery' 未收录于默认标量映射且未在 config\.scalars 显式映射/);

    const ir = await extractContractIR({
      ...base,
      config: { groupOverrides: { thing: "S" }, scalars: { Mystery: "string" } },
    });
    expect(ir.scalars).toEqual({ Mystery: "string" });
    expect(ir.types.find((t) => t.name === "Thing")?.fields.find((f) => f.name === "secret")?.isScalar).toBe(true);
    expect(ir.operations.find((o) => o.field === "thing")?.selection).toBe("secret");
    expect(renderTsClient(ir)).toContain("secret: string | null;");
  });

  it("fails loud on undefined type/scalar references", async () => {
    const schema = `
      type Query { thing: MissingType }
    `;
    await expect(extractContractIR({
      schemaText: schema,
      apiContract: EMPTY_API_CONTRACT,
      errorCodes: ERROR_CODES,
      config: { groupOverrides: { thing: "S" } },
    })).rejects.toThrow(/未定义的类型\/标量 'MissingType'/);
  });

  it("emit-ts fails loud when reachable field references unknown type/scalar; old IR missing UnsignedByte fails loud in TS/ArkTS", async () => {
    const ir = await loadRealSchemaIr();
    const unknownField = structuredClone(ir);
    unknownField.types.find((t) => t.name === "ImportQuestionsReqDtoInput")!.fields.push({
      name: "mystery",
      gqlType: "MysteryScalar",
      isNonNull: true,
      isList: false,
      isScalar: true,
    });
    expect(() => renderTsClient(unknownField)).toThrow(/未定义类型\/标量 'MysteryScalar'/);

    // MINOR-2: arg interface undefined type fail-loud branch
    const unknownArg = structuredClone(ir);
    unknownArg.operations.find((o) => o.field === "importQuestions")!.args.push({
      name: "mysteryArg",
      gqlType: "MysteryArg",
      isNonNull: true,
      isList: false,
      variableType: "MysteryArg!",
    });
    expect(() => renderTsClient(unknownArg)).toThrow(/参数 'mysteryArg'.*MysteryArg/);

    // NIT-1: union referenced by TS emitter gets explicit unsupported error, not "undefined type"
    const withUnion = structuredClone(ir);
    withUnion.unions = ["ImportUnion"];
    withUnion.types.find((t) => t.name === "ImportQuestionsReqDtoInput")!.fields.push({
      name: "unionField",
      gqlType: "ImportUnion",
      isNonNull: false,
      isList: false,
      isScalar: false,
    });
    expect(() => renderTsClient(withUnion)).toThrow(/union.*TS emitter 不支持/);

    const missing = structuredClone(ir) as ContractIR & { scalarWires: Record<string, unknown> };
    delete missing.scalarWires.UnsignedByte;
    expect(() => renderTsClient(missing)).toThrow(/scalarWires.*UnsignedByte/);
    expect(() => renderArktsContract(missing)).toThrow(/UnsignedByte/);
  });

  it("public @tkwf/tsclient/cli subpath is declared in package exports", () => {
    const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
      exports?: Record<string, { types?: string; import?: string }>;
    };
    expect(pkg.exports?.["./cli"]).toEqual({
      types: "./dist/cli/tkwf-contract.d.ts",
      import: "./dist/cli/tkwf-contract.js",
    });
    expect(typeof runCli).toBe("function");
  });

  const dmpDir = process.env.TKWF_DMP_MERCHANT_DIR ?? "F:\\LoongBa_Git\\DMP-Lite\\.TKWF\\merchant";
  const dmpRoot = process.env.TKWF_DMP_ROOT ?? (process.env.TKWF_DMP_MERCHANT_DIR ? join(dmpDir, "..", "..") : "F:\\LoongBa_Git\\DMP-Lite");
  const dmpRequired = [
    join(dmpDir, "schema.graphql"),
    join(dmpDir, "api-contract.json"),
    join(dmpDir, "error-codes.json"),
    join(dmpRoot, "tkwf-codegen.json"),
  ];
  const dmpAvailable = dmpRequired.every((p) => existsSync(p));
  if (!dmpAvailable) {
    console.warn(`[hardening.test] DMP-Lite real schema not found (${dmpDir}); skipping DMP regression test (CI coverage is provided by real-schema fixture).`);
  }
  (dmpAvailable ? it : it.skip)("DMP-Lite real merchant schema: Any/Url fields are scalars; operations/services unchanged", async () => {
    const ir = await extractContractIR({
      schemaText: readFileSync(dmpRequired[0]!, "utf8"),
      apiContract: JSON.parse(readFileSync(dmpRequired[1]!, "utf8")),
      errorCodes: JSON.parse(readFileSync(dmpRequired[2]!, "utf8")),
      config: JSON.parse(readFileSync(dmpRequired[3]!, "utf8")),
    });
    expect(ir.scalarWires?.UnsignedByte).toBe("number");
    const anyFields = ir.types.flatMap((t) => t.fields.filter((f) => f.gqlType === "Any"));
    expect(anyFields.length).toBeGreaterThan(0);
    expect(anyFields.every((f) => f.isScalar)).toBe(true);
    const urlFields = ir.types.flatMap((t) => t.fields.filter((f) => f.gqlType === "Url" || f.gqlType === "URL"));
    expect(urlFields.every((f) => f.isScalar)).toBe(true);

    // 旧产物差集仅作记录（消费方按通知重抽后不再断言旧状态，避免框架测试因消费方迁移而变红）
    const oldIrPath = join(dmpDir, "contract.ir.json");
    if (existsSync(oldIrPath)) {
      const oldIr = JSON.parse(readFileSync(oldIrPath, "utf8")) as ContractIR;
      if (oldIr.schemaHash === ir.schemaHash) {
        expect(ir.operations.map((o) => [o.field, o.service])).toEqual(oldIr.operations.map((o) => [o.field, o.service]));
      }
    }
  });
});

const AUTO_ENTITY_SCHEMA = `
  scalar Long
  scalar UnsignedByte
  type Query {
    ping: Boolean!
    item(first: Int): ItemConnection
    Item_aggregate: Int
  }
  type Item { id: ID! name: String score: Long flags: UnsignedByte }
  type ItemConnection { nodes: [Item!]! totalCount: Int! }
  input ItemFilterInput { id: StringOperationFilterInput }
  input StringOperationFilterInput { eq: String }
`;

describe("v4.10.184 VEntity grouping auto-derivation (C10)", () => {
  it("derives resolverField and <Entity>_aggregate to entity name without groupOverrides; explicit override still wins", async () => {
    const base = {
      schemaText: AUTO_ENTITY_SCHEMA,
      apiContract: EMPTY_API_CONTRACT,
      errorCodes: ERROR_CODES,
    };
    const auto = await extractContractIR({ ...base, config: { groupOverrides: { ping: "System" } } });
    expect(auto.operations.map((o) => [o.field, o.service])).toEqual([
      ["ping", "System"],
      ["item", "Item"],
      ["Item_aggregate", "Item"],
    ]);
    const item = auto.queryableEntities.find((e) => e.name === "Item")!;
    expect(item.resolverField).toBe("item");
    // C3: operatorFamily 由 wire 派生——bigint(Long)→number、UnsignedByte(number)→number、Decimal→decimal
    expect(item.fields.find((f) => f.name === "id")?.operatorFamily).toBe("string");
    expect(item.fields.find((f) => f.name === "score")?.operatorFamily).toBe("number");
    expect(item.fields.find((f) => f.name === "flags")?.operatorFamily).toBe("number");

    const overridden = await extractContractIR({
      ...base,
      config: { groupOverrides: { ping: "System", item: "CustomService", Item_aggregate: "CustomService" } },
    });
    expect(overridden.operations.find((o) => o.field === "item")?.service).toBe("CustomService");
    expect(overridden.operations.find((o) => o.field === "Item_aggregate")?.service).toBe("CustomService");

    // 显式 override 与自动推导等价（同映射）→ 除 contractHash/configHash 外业务字段零 diff
    const explicitSame = await extractContractIR({
      ...base,
      config: { groupOverrides: { ping: "System", item: "Item", Item_aggregate: "Item" } },
    });
    const { contractHash: autoHash, manifest: autoManifest, ...autoRest } = auto;
    const { contractHash: ovHash, manifest: ovManifest, ...ovRest } = explicitSame;
    expect(autoHash).not.toBe(ovHash);
    expect(autoManifest.sourceHashes.config).not.toBe(ovManifest.sourceHashes.config);
    expect(ovRest).toEqual(autoRest);

    // unexposed 仍排除；与显式 override 互斥
    const excluded = await extractContractIR({
      ...base,
      config: { groupOverrides: { ping: "System" }, exposureStatus: { Item_aggregate: "unexposed" } },
    });
    expect(excluded.operations.map((o) => o.field)).toEqual(["ping", "item"]);
    expect(excluded.operations.find((o) => o.field === "item")?.service).toBe("Item");
    await expect(extractContractIR({
      ...base,
      config: {
        groupOverrides: { ping: "System", Item_aggregate: "Item" },
        exposureStatus: { Item_aggregate: "unexposed" },
      },
    })).rejects.toThrow(/互斥/);
  });

  it("non-VEntity operation without controller/override still fails loud", async () => {
    const schema = AUTO_ENTITY_SCHEMA.replace("ping: Boolean!", "stray: String");
    await expect(extractContractIR({
      schemaText: schema,
      apiContract: EMPTY_API_CONTRACT,
      errorCodes: ERROR_CODES,
    })).rejects.toThrow(/stray.*缺少权威服务分组/);
  });

  it("derived grouping key conflict fails loud", async () => {
    const schema = `
      type Query {
        Item_aggregate: OtherConnection
        item: ItemConnection
      }
      type Item { id: ID! }
      type Other { id: ID! }
      type ItemConnection { nodes: [Item!]! totalCount: Int! }
      type OtherConnection { nodes: [Other!]! totalCount: Int! }
      input ItemFilterInput { id: StringOperationFilterInput }
      input OtherFilterInput { id: StringOperationFilterInput }
      input StringOperationFilterInput { eq: String }
    `;
    await expect(extractContractIR({
      schemaText: schema,
      apiContract: EMPTY_API_CONTRACT,
      errorCodes: ERROR_CODES,
    })).rejects.toThrow(/自动推导分组键冲突/);
  });
});
