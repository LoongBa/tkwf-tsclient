import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { extractContractIR, renderTsErrorCodes, canonicalJson } from "./extract";

const SCHEMA = `
type Query {
  ping: Boolean!
  paymentLog(first: Int, after: String, where: PaymentLogFilterInput): PaymentLogConnection
}
type Mutation {
  loginByPassword(userName: String!, password: String!): LoginPayload!
  risky: Boolean
}
type LoginPayload { success: Boolean! userName: String sessionKey: String }
input PaymentLogFilterInput { id: LongOperationFilterInput }
input LongOperationFilterInput { eq: Long }
input SortEnumType { unused: String }
type PaymentLog { id: Long! amount: Decimal! paymentTime: DateTime! status: OrderStatus! remark: String }
enum OrderStatus { PENDING PAID }
type PaymentLogConnection { nodes: [PaymentLog!]! totalCount: Int! }
scalar Long
scalar Decimal
scalar DateTime
`;

const API_CONTRACT = {
  schemaVersion: 1,
  sourceHash: "sha256:x",
  domain: "merchant",
  controllers: [
    {
      name: "AuthController",
      methods: [
        { name: "LoginByPasswordAsync", graphqlField: "loginByPassword", isExposed: true, apiType: "Mutation", restMethod: "POST", restRoute: "/auth/login-by-password", moduleKey: "", moduleDefaultPrefix: "", parameterBindings: [] },
      ],
    },
    {
      name: "PaymentLogQueryController",
      methods: [
        { name: "PaymentLog", graphqlField: "paymentLog", isExposed: true, apiType: "Query", restMethod: "", restRoute: "", moduleKey: "", moduleDefaultPrefix: "", parameterBindings: [] },
      ],
    },
  ],
};

const ERROR_CODES = {
  schemaVersion: 1,
  sourceHash: "sha256:y",
  codes: [
    { name: "AuthRequired", code: "AUTH_REQUIRED", category: "auth", description: "d", defaultHandling: "redirectLogin" },
    { name: "Forbidden", code: "FORBIDDEN", category: "auth", description: "d", defaultHandling: "deny" },
  ],
};

describe("S1 shared contract extractor (ADR150)", () => {
  it("extracts IR with authoritative service grouping, selection, variableTypes, queryableEntities", async () => {
    const ir = await extractContractIR({
      schemaText: SCHEMA,
      apiContract: API_CONTRACT,
      errorCodes: ERROR_CODES,
      config: {
        groupOverrides: { ping: "Auth" },
        exposureStatus: { risky: "unexposed" },
        errorCodes: ["OPEN_CODE"],
      },
    });

    expect(ir.irSchemaVersion).toBe(1);
    expect(ir.domain).toBe("merchant");
    expect(ir.contractHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(ir.operations.map((o) => o.field)).toEqual(["ping", "paymentLog", "loginByPassword"]);
    expect(ir.operations.find((o) => o.field === "loginByPassword")?.service).toBe("Auth");
    expect(ir.operations.find((o) => o.field === "paymentLog")?.service).toBe("PaymentLogQuery");
    // 显式 override 优先于 api-contract（ping 不在 api-contract 中 → 必须靠 override）
    expect(ir.operations.find((o) => o.field === "ping")?.service).toBe("Auth");

    const login = ir.operations.find((o) => o.field === "loginByPassword")!;
    expect(login.variableTypes).toEqual({ userName: "String!", password: "String!" });
    expect(login.selection).toBe("success userName sessionKey");
    expect(login.rest?.route).toBe("/auth/login-by-password");

    const entity = ir.queryableEntities.find((e) => e.name === "PaymentLog")!;
    expect(entity.resolverField).toBe("paymentLog");
    expect(entity.defaultFields).toEqual(["id", "amount", "paymentTime", "status", "remark"]);
    expect(entity.fields.find((f) => f.name === "status")?.operatorFamily).toBe("enum");

    expect(ir.enums.find((e) => e.name === "OrderStatus")?.values).toEqual(["PENDING", "PAID"]);
    expect(ir.errorCodes.map((e) => e.code)).toEqual(["AUTH_REQUIRED", "FORBIDDEN", "OPEN_CODE"]);
  });

  it("fails loud when operation has no authoritative group and no override", async () => {
    await expect(extractContractIR({
      schemaText: SCHEMA,
      apiContract: API_CONTRACT,
      errorCodes: ERROR_CODES,
    })).rejects.toThrow(/ping.*缺少权威服务分组/);
  });

  it("fails loud on missing/empty api-contract or error-codes", async () => {
    await expect(extractContractIR({ schemaText: SCHEMA, apiContract: { controllers: [] }, errorCodes: ERROR_CODES }))
      .rejects.toThrow(/api-contract/);
    await expect(extractContractIR({ schemaText: SCHEMA, apiContract: API_CONTRACT, errorCodes: { codes: [] } }))
      .rejects.toThrow(/error-codes/);
  });

  it("fails loud on blank controller name / exposed method graphqlField", async () => {
    await expect(extractContractIR({
      schemaText: SCHEMA,
      apiContract: { controllers: [{ name: " ", methods: [] }] },
      errorCodes: ERROR_CODES,
    })).rejects.toThrow(/控制器 name 为空/);

    await expect(extractContractIR({
      schemaText: SCHEMA,
      apiContract: {
        controllers: [{ name: "AuthController", methods: [{ name: "X", graphqlField: "", isExposed: true }] }],
      },
      errorCodes: ERROR_CODES,
    })).rejects.toThrow(/graphqlField 为空/);
  });

  it("is deterministic and contractHash changes when schema changes", async () => {
    const cfg = { groupOverrides: { ping: "Auth" }, exposureStatus: { risky: "unexposed" as const } };
    const a = await extractContractIR({ schemaText: SCHEMA, apiContract: API_CONTRACT, errorCodes: ERROR_CODES, config: cfg });
    const b = await extractContractIR({ schemaText: SCHEMA, apiContract: API_CONTRACT, errorCodes: ERROR_CODES, config: cfg });
    expect(a.contractHash).toBe(b.contractHash);
    const c = await extractContractIR({ schemaText: SCHEMA + "\n# comment", apiContract: API_CONTRACT, errorCodes: ERROR_CODES, config: cfg });
    expect(c.contractHash).not.toBe(a.contractHash);
  });

  it("persists doc/scalars config in IR and config drift changes contractHash", async () => {
    const baseConfig = { groupOverrides: { ping: "Auth", risky: "Auth" } };
    const withDoc = {
      ...baseConfig,
      scalars: { Decimal: "string" },
      doc: {
        domainName: "Demo Merchant",
        ignoredFields: ["toDto"],
        pageMapping: { "/home": ["ping"] },
        blockingPages: { risky: "/home" },
        descriptions: { ping: "health" },
      },
    };
    const a = await extractContractIR({ schemaText: SCHEMA, apiContract: API_CONTRACT, errorCodes: ERROR_CODES, config: baseConfig });
    const b = await extractContractIR({ schemaText: SCHEMA, apiContract: API_CONTRACT, errorCodes: ERROR_CODES, config: withDoc });
    expect(b.scalars).toEqual({ Decimal: "string" });
    expect(b.doc?.domainName).toBe("Demo Merchant");
    expect(b.doc?.pageMapping).toEqual({ "/home": ["ping"] });
    expect(b.doc?.blockingPages).toEqual({ risky: "/home" });
    expect(b.contractHash).not.toBe(a.contractHash);

    await expect(extractContractIR({
      schemaText: SCHEMA,
      apiContract: API_CONTRACT,
      errorCodes: ERROR_CODES,
      config: { groupOverrides: { ping: "Auth", risky: "Auth" }, doc: { pageMapping: { "/x": [""] } } },
    })).rejects.toThrow(/pageMapping/);
  });

  it("src/generated/error-codes.ts is the generated artifact from contracts/error-codes.json", () => {
    const source = JSON.parse(
      readFileSync(fileURLToPath(new URL("../../contracts/error-codes.json", import.meta.url)), "utf8"),
    );
    const generated = readFileSync(
      fileURLToPath(new URL("../generated/error-codes.ts", import.meta.url)),
      "utf8",
    );
    expect(generated).toBe(renderTsErrorCodes(source));
  });

  it("renderTsErrorCodes generates single-source constants", () => {
    const ts = renderTsErrorCodes(ERROR_CODES);
    expect(ts).toContain("// <auto-generated/>");
    expect(ts).toContain('AuthRequired: "AUTH_REQUIRED"');
    expect(ts).toContain('AUTH_REQUIRED: ErrorCodes.AuthRequired');
  });

  it("canonicalJson sorts object keys deterministically", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [3, { z: 1, y: 2 }] } }))
      .toBe('{"a":{"c":[3,{"y":2,"z":1}],"d":2},"b":1}');
  });
});
