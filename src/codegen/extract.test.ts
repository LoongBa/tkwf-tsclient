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
input SortEnumType { unused: String ids: [Long!] tags: [String] }
type PaymentLog { id: Long! amount: Decimal! paymentTime: DateTime! status: OrderStatus! remark: String }
enum OrderStatus { PENDING PAID }
type PaymentLogConnection { nodes: [PaymentLog!]! totalCount: Int! }
scalar Long
scalar Decimal
scalar DateTime
`;

const API_CONTRACT = {
  schemaVersion: 2,
  sourceHash: "sha256:x",
  domain: "merchant",
  controllers: [
    {
      name: "AuthController",
      methods: [
        { name: "LoginByPasswordAsync", graphqlField: "loginByPassword", isExposed: true, exposeGraphQL: true, apiType: "Mutation", restMethod: "POST", restRoute: "/auth/login-by-password", moduleKey: "", moduleDefaultPrefix: "", parameterBindings: [] },
      ],
    },
    {
      name: "PaymentLogQueryController",
      methods: [
        { name: "PaymentLog", graphqlField: "paymentLog", isExposed: true, exposeGraphQL: true, apiType: "Query", restMethod: "", restRoute: "", moduleKey: "", moduleDefaultPrefix: "", parameterBindings: [] },
      ],
    },
  ],
};

const ERROR_CODES = {
  schemaVersion: 2,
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
    expect(entity.fields.find((f) => f.name === "amount")?.operatorFamily).toBe("decimal");
    expect(ir.scalarWires?.Decimal).toBe("decimal");
    expect(ir.scalarWires?.Long).toBe("bigint");
    expect(Object.keys(ir.scalarWires ?? {})).toEqual([
      "String", "ID", "UUID", "Url", "URL", "Int", "Float", "Byte", "Short", "UnsignedByte",
      "Long", "Decimal", "DateTime", "LocalDate", "Boolean", "Any", "JSON",
    ]);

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
      apiContract: { schemaVersion: 2, domain: "merchant", controllers: [{ name: " ", methods: [] }] },
      errorCodes: ERROR_CODES,
    })).rejects.toThrow(/控制器 name 为空/);

    await expect(extractContractIR({
      schemaText: SCHEMA,
      apiContract: {
        schemaVersion: 2,
        domain: "merchant",
        controllers: [{ name: "AuthController", methods: [{ name: "X", graphqlField: "", isExposed: true, exposeGraphQL: true }] }],
      },
      errorCodes: ERROR_CODES,
    })).rejects.toThrow(/graphqlField 为空/);
  });

  it("S3 复审 S-1: domain 必填非空（options 或 api-contract）且始终写入 IR", async () => {
    const noDomainConfig = { groupOverrides: { ping: "Auth" }, exposureStatus: { risky: "unexposed" as const } };
    await expect(extractContractIR({
      schemaText: SCHEMA,
      apiContract: { ...API_CONTRACT, domain: undefined },
      errorCodes: ERROR_CODES,
      config: noDomainConfig,
    })).rejects.toThrow(/domain 必须是非空字符串/);

    await expect(extractContractIR({
      schemaText: SCHEMA,
      apiContract: { ...API_CONTRACT, domain: "   " },
      errorCodes: ERROR_CODES,
      config: noDomainConfig,
    })).rejects.toThrow(/domain 必须是非空字符串/);

    await expect(extractContractIR({
      schemaText: SCHEMA,
      apiContract: API_CONTRACT,
      errorCodes: ERROR_CODES,
      config: noDomainConfig,
      domain: "  ",
    })).rejects.toThrow(/domain 必须是非空字符串/);

    const ir = await extractContractIR({
      schemaText: SCHEMA,
      apiContract: API_CONTRACT,
      errorCodes: ERROR_CODES,
      config: noDomainConfig,
      domain: "billing",
    });
    expect(ir.domain).toBe("billing");
  });

  it("S1 审核: rejects legacy schemaVersion / missing exposeGraphQL / REST half-missing / duplicate graphqlField", async () => {
    await expect(extractContractIR({
      schemaText: SCHEMA,
      apiContract: { ...API_CONTRACT, schemaVersion: 1 },
      errorCodes: ERROR_CODES,
    })).rejects.toThrow(/api-contract\.schemaVersion/);

    await expect(extractContractIR({
      schemaText: SCHEMA,
      apiContract: API_CONTRACT,
      errorCodes: { ...ERROR_CODES, schemaVersion: 1 },
    })).rejects.toThrow(/error-codes\.schemaVersion/);

    const noFlag = structuredClone(API_CONTRACT) as any;
    delete noFlag.controllers[0].methods[0].exposeGraphQL;
    await expect(extractContractIR({
      schemaText: SCHEMA,
      apiContract: noFlag,
      errorCodes: ERROR_CODES,
      config: { groupOverrides: { ping: "Auth" } },
    })).rejects.toThrow(/缺少 exposeGraphQL/);

    const halfRest = structuredClone(API_CONTRACT) as any;
    halfRest.controllers[0].methods[0].restRoute = "";
    halfRest.controllers[0].methods[0].restMethod = "GET";
    await expect(extractContractIR({
      schemaText: SCHEMA,
      apiContract: halfRest,
      errorCodes: ERROR_CODES,
      config: { groupOverrides: { ping: "Auth" } },
    })).rejects.toThrow(/REST 字段半缺失/);

    const dup = structuredClone(API_CONTRACT);
    dup.controllers.push({
      name: "DupController",
      methods: [
        { name: "DupPaymentLog", graphqlField: "paymentLog", isExposed: true, exposeGraphQL: true, apiType: "Query", restMethod: "", restRoute: "", moduleKey: "", moduleDefaultPrefix: "", parameterBindings: [] },
      ],
    });
    await expect(extractContractIR({
      schemaText: SCHEMA,
      apiContract: dup,
      errorCodes: ERROR_CODES,
      config: { exposureStatus: { risky: "unexposed" } },
    })).rejects.toThrow(/重复 GraphQL 暴露字段 'paymentLog'/);
  });

  it("S1 审核 BLOCKER-1: REST-only (exposeGraphQL=false) 方法不参与 GraphQL 暴露 join，REST 只取同一暴露方法", async () => {
    const restOnly = {
      schemaVersion: 2,
      sourceHash: "sha256:x",
      domain: "merchant",
      controllers: [
        {
          name: "PasswordLoginController",
          methods: [
            { name: "LoginAsync", graphqlField: "loginByPassword", isExposed: true, exposeGraphQL: true, apiType: "Mutation", restMethod: "POST", restRoute: "/login/password", moduleKey: "", moduleDefaultPrefix: "", parameterBindings: [] },
          ],
        },
        {
          name: "ExternalLoginController",
          methods: [
            { name: "LoginAsync", graphqlField: "loginByPassword", isExposed: true, exposeGraphQL: false, apiType: "Mutation", restMethod: "POST", restRoute: "/login/external", moduleKey: "", moduleDefaultPrefix: "", parameterBindings: [] },
          ],
        },
      ],
    };
    const ir = await extractContractIR({
      schemaText: SCHEMA,
      apiContract: restOnly as never,
      errorCodes: ERROR_CODES,
      config: { groupOverrides: { ping: "Auth" }, exposureStatus: { risky: "unexposed", paymentLog: "unexposed" } },
    });
    const op = ir.operations.find((o) => o.field === "loginByPassword")!;
    expect(op.service).toBe("PasswordLogin");
    expect(op.rest?.route).toBe("/login/password");

    // 仅 REST-only 暴露时（无 exposeGraphQL=true）不得被当作 GraphQL 暴露
    const onlyRest = structuredClone(restOnly);
    onlyRest.controllers = [onlyRest.controllers[1]];
    await expect(extractContractIR({
      schemaText: SCHEMA,
      apiContract: onlyRest,
      errorCodes: ERROR_CODES,
      config: { groupOverrides: { ping: "Auth" }, exposureStatus: { risky: "unexposed", paymentLog: "unexposed" } },
    })).rejects.toThrow(/缺少权威服务分组/);
  });

  it("S1 审核: groupOverrides 必须命中 schema 操作、与 unexposed 互斥、服务名非空", async () => {
    await expect(extractContractIR({
      schemaText: SCHEMA,
      apiContract: API_CONTRACT,
      errorCodes: ERROR_CODES,
      config: { groupOverrides: { noSuchOp: "Auth" }, exposureStatus: { risky: "unexposed" } },
    })).rejects.toThrow(/groupOverrides\['noSuchOp'\] 未命中/);

    await expect(extractContractIR({
      schemaText: SCHEMA,
      apiContract: API_CONTRACT,
      errorCodes: ERROR_CODES,
      config: { groupOverrides: { risky: "Auth" }, exposureStatus: { risky: "unexposed" } },
    })).rejects.toThrow(/互斥/);

    await expect(extractContractIR({
      schemaText: SCHEMA,
      apiContract: API_CONTRACT,
      errorCodes: ERROR_CODES,
      config: { groupOverrides: { risky: "  " } },
    })).rejects.toThrow(/服务分组名称为空/);
  });

  it("S1 审核 MAJOR-2: 透传 listElemNonNull（args 与 fields 的 [T] vs [T!]）", async () => {
    const ir = await extractContractIR({
      schemaText: SCHEMA,
      apiContract: API_CONTRACT,
      errorCodes: ERROR_CODES,
      config: { groupOverrides: { ping: "Auth" }, exposureStatus: { risky: "unexposed" } },
    });
    const input = ir.types.find((t) => t.name === "SortEnumType")!;
    expect(input.fields.find((f) => f.name === "ids")?.listElemNonNull).toBe(true);
    expect(input.fields.find((f) => f.name === "tags")?.listElemNonNull).toBeUndefined();

    const schemaWithArgs = SCHEMA.replace(
      "loginByPassword(userName: String!, password: String!): LoginPayload!",
      "loginByPassword(userName: String!, password: String!, ids: [Long!], tags: [String]): LoginPayload!",
    );
    const ir2 = await extractContractIR({
      schemaText: schemaWithArgs,
      apiContract: API_CONTRACT,
      errorCodes: ERROR_CODES,
      config: { groupOverrides: { ping: "Auth" }, exposureStatus: { risky: "unexposed" } },
    });
    const login = ir2.operations.find((o) => o.field === "loginByPassword")!;
    expect(login.args.find((a) => a.name === "ids")).toMatchObject({ isList: true, listElemNonNull: true, variableType: "[Long!]" });
    expect(login.args.find((a) => a.name === "tags")).toMatchObject({ isList: true, variableType: "[String]" });
    expect(login.args.find((a) => a.name === "tags")?.listElemNonNull).toBeUndefined();
  });

  it("S3 审核 M-2: 透传操作返回值 returnListElemNonNull，并保留 interface 类型", async () => {
    const schema = `
      type Query {
        listA: [String!]!
        listB: [String]
        listC: [String!]
        node: Node
      }
      interface Node { id: ID! }
    `;
    const ir = await extractContractIR({
      schemaText: schema,
      apiContract: {
        schemaVersion: 2,
        domain: "merchant",
        controllers: [{ name: "DummyController", methods: [] }],
      },
      errorCodes: ERROR_CODES,
      config: { groupOverrides: { listA: "S", listB: "S", listC: "S", node: "S" } },
    });
    const byField = (name: string) => ir.operations.find((o) => o.field === name)!;
    expect(byField("listA")).toMatchObject({ returnIsList: true, returnListElemNonNull: true });
    expect(byField("listB").returnListElemNonNull).toBeUndefined();
    expect(byField("listC")).toMatchObject({ returnIsList: true, returnListElemNonNull: true });
    expect(ir.types.find((t) => t.name === "Node")?.kind).toBe("interface");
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

  it("S1 审核 MINOR-1: clientOnly 码不进 SERVER_CODE_MAP；非法标识符/格式/重复码 fail-loud", () => {
    const ts = renderTsErrorCodes({
      schemaVersion: 2,
      codes: [
        { name: "NetworkError", code: "NETWORK_ERROR", clientOnly: true },
        { name: "AuthRequired", code: "AUTH_REQUIRED" },
      ],
    });
    expect(ts).toContain('NetworkError: "NETWORK_ERROR"');
    expect(ts).toContain("AUTH_REQUIRED: ErrorCodes.AuthRequired");
    expect(ts).not.toContain("NETWORK_ERROR: ErrorCodes.NetworkError");

    expect(() => renderTsErrorCodes({ codes: [{ name: "bad-name", code: "BAD_CODE" }] })).toThrow(/不是合法 TS 标识符/);
    expect(() => renderTsErrorCodes({ codes: [{ name: "Bad", code: "bad-code" }] })).toThrow(/格式非法/);
    expect(() => renderTsErrorCodes({ codes: [{ name: "A", code: "X" }, { name: "A", code: "Y" }] })).toThrow(/重复 name/);
    expect(() => renderTsErrorCodes({ codes: [{ name: "A", code: "X" }, { name: "B", code: "X" }] })).toThrow(/重复 code/);
    expect(() => renderTsErrorCodes({ codes: [] })).toThrow(/为空/);
  });

  it("fails loud on duplicate names/codes in source error-codes.json (shared extract validation)", async () => {
    const baseConfig = { groupOverrides: { ping: "Auth", risky: "Auth" } };
    const dupName = structuredClone(ERROR_CODES);
    dupName.codes.push({ ...dupName.codes[0]!, code: "OTHER_CODE" });
    await expect(extractContractIR({
      schemaText: SCHEMA,
      apiContract: API_CONTRACT,
      errorCodes: dupName,
      config: baseConfig,
    })).rejects.toThrow(/error-codes\.codes\[2\].*name "AuthRequired" 重复/);

    const dupCode = structuredClone(ERROR_CODES);
    dupCode.codes.push({ ...dupCode.codes[0]!, name: "OtherName" });
    await expect(extractContractIR({
      schemaText: SCHEMA,
      apiContract: API_CONTRACT,
      errorCodes: dupCode,
      config: baseConfig,
    })).rejects.toThrow(/error-codes\.codes\[2\].*code "AUTH_REQUIRED" 重复/);
  });

  it("validates config.errorCodes (format/dup/canonical conflicts/category guard) and trims entries", async () => {
    const baseConfig = { groupOverrides: { ping: "Auth", risky: "Auth" } };
    const withCodes = await extractContractIR({
      schemaText: SCHEMA,
      apiContract: API_CONTRACT,
      errorCodes: { ...ERROR_CODES, codes: ERROR_CODES.codes.map((c: { category?: string }) => ({ ...c, category: c.category === "consumer" ? "business" : c.category })) },
      config: { ...baseConfig, errorCodes: [" ROLE_DENIED ", "ROLE_DENIED"] },
    }).catch((e) => e as Error);
    expect(withCodes).toBeInstanceOf(Error); // duplicate after trim

    const accepted = await extractContractIR({
      schemaText: SCHEMA,
      apiContract: API_CONTRACT,
      errorCodes: ERROR_CODES,
      config: { ...baseConfig, errorCodes: [" ROLE_DENIED ", "ACCOUNT_FROZEN"] },
    });
    expect(accepted.errorCodes.filter((c) => c.category === "consumer").map((c) => [c.name, c.code]))
      .toEqual([["ROLE_DENIED", "ROLE_DENIED"], ["ACCOUNT_FROZEN", "ACCOUNT_FROZEN"]]);

    const bads: Array<[unknown, RegExp]> = [
      ["ROLE_DENIED", /必须为字符串数组/],
      [[42], /必须为非空字符串/],
      [["   "], /必须为非空字符串/],
      [["ROLE-DENIED"], /SCREAMING_SNAKE_CASE/],
      [["role_denied"], /SCREAMING_SNAKE_CASE/],
      [["ROLE__DENIED"], /SCREAMING_SNAKE_CASE/],
      [["ROLE_DENIED_"], /SCREAMING_SNAKE_CASE/],
      [["ROLE_DENIED", "ROLE_DENIED"], /重复开放码/],
      [["AUTH_REQUIRED"], /规范错误码冲突/],
      [["TIMEOUT"], /规范错误码冲突/],
      [["CANCELLED"], /规范错误码冲突/],
    ];
    for (const [errorCodes, pattern] of bads) {
      await expect(extractContractIR({
        schemaText: SCHEMA,
        apiContract: API_CONTRACT,
        errorCodes: ERROR_CODES,
        config: { ...baseConfig, errorCodes: errorCodes as string[] },
      })).rejects.toThrow(pattern);
    }

    const reservedCategory = structuredClone(ERROR_CODES);
    reservedCategory.codes[0] = { ...reservedCategory.codes[0], category: "consumer" };
    await expect(extractContractIR({
      schemaText: SCHEMA,
      apiContract: API_CONTRACT,
      errorCodes: reservedCategory,
      config: baseConfig,
    })).rejects.toThrow(/保留 category "consumer"/);
  });

  it("v4.10.174: derives rest metadata from controller-level module fields and normalizes method/source", async () => {
    const contract = structuredClone(API_CONTRACT) as any;
    contract.controllers[0].moduleKey = "AuthCenter";
    contract.controllers[0].moduleDefaultPrefix = "auth";
    contract.controllers[0].methods[0].restMethod = " post ";
    contract.controllers[0].methods[0].parameterBindings = [
      { name: "input", source: " body ", wireName: "request", isBodyWrapper: false },
      { name: "traceId", source: "query", wireName: "trace_id", isBodyWrapper: false },
    ];
    const ir = await extractContractIR({
      schemaText: SCHEMA,
      apiContract: contract,
      errorCodes: ERROR_CODES,
      config: { groupOverrides: { ping: "Auth", risky: "Auth" } },
    });
    const rest = ir.operations.find((o) => o.field === "loginByPassword")!.rest;
    expect(rest).toEqual({
      method: "POST",
      route: "/auth/login-by-password",
      moduleKey: "AuthCenter",
      moduleDefaultPrefix: "auth",
      exposed: true,
      bindings: [
        { name: "input", source: "Body", wireName: "request", isBodyWrapper: false },
        { name: "traceId", source: "Query", wireName: "trace_id", isBodyWrapper: false },
      ],
    });
  });

  it("v4.10.174: rejects unsupported REST method and binding source at extract time", async () => {
    const badMethod = structuredClone(API_CONTRACT) as any;
    badMethod.controllers[0].methods[0].restMethod = "PROPFIND";
    await expect(extractContractIR({
      schemaText: SCHEMA,
      apiContract: badMethod,
      errorCodes: ERROR_CODES,
      config: { groupOverrides: { ping: "Auth" } },
    })).rejects.toThrow(/REST 方法 'PROPFIND' 非法/);

    const badSource = structuredClone(API_CONTRACT) as any;
    badSource.controllers[0].methods[0].parameterBindings = [
      { name: "input", source: "Header", wireName: "x", isBodyWrapper: false },
    ];
    await expect(extractContractIR({
      schemaText: SCHEMA,
      apiContract: badSource,
      errorCodes: ERROR_CODES,
      config: { groupOverrides: { ping: "Auth" } },
    })).rejects.toThrow(/source 'Header' 非法/);

    for (const poisoned of ["constructor", "__proto__", "toString"]) {
      const badSourceProto = structuredClone(API_CONTRACT) as any;
      badSourceProto.controllers[0].methods[0].parameterBindings = [
        { name: "input", source: poisoned, wireName: "x", isBodyWrapper: false },
      ];
      await expect(extractContractIR({
        schemaText: SCHEMA,
        apiContract: badSourceProto,
        errorCodes: ERROR_CODES,
        config: { groupOverrides: { ping: "Auth" } },
      })).rejects.toThrow(/非法（仅支持 Route\/Query\/Body\/None）/);
    }

    const badWrapper = structuredClone(API_CONTRACT) as any;
    badWrapper.controllers[0].methods[0].parameterBindings = [
      { name: "input", source: "Body", wireName: "request", isBodyWrapper: "true" },
    ];
    await expect(extractContractIR({
      schemaText: SCHEMA,
      apiContract: badWrapper,
      errorCodes: ERROR_CODES,
      config: { groupOverrides: { ping: "Auth" } },
    })).rejects.toThrow(/isBodyWrapper 必须为布尔值/);
  });

  it("canonicalJson sorts object keys deterministically", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [3, { z: 1, y: 2 }] } }))
      .toBe('{"a":{"c":[3,{"y":2,"z":1}],"d":2},"b":1}');
  });
});
