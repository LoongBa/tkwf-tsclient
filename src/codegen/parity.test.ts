// v4.10.169 (ADR150 / S1.4): 平价护栏 —— 同一 schema + api-contract 下
// 「旧 gen-ts-client 产物」与「IR 产物」行为等价。
// legacy.ts-client.g.ts 由旧 scripts/gen-ts-client.ts 在同一 fixture schema 上生成（冻结基线）。
// 比较项：操作集合（Query/Mutation）、operationSelection、per-operation 方法签名、QueryBuilder 默认字段。
// 差异仅允许新增 export（新产物额外导出 operationKinds / operationVariableTypes / contractHash 等）；
// 服务分组变化（G16 权威 controller）与旧生成器输入列表字段 bug 修正不计入行为对比。
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { extractContractIR, renderTsClient } from "./index";

const fixture = (name: string): string =>
  fileURLToPath(new URL(`../../test-fixtures/parity/${name}`, import.meta.url));

interface Behavior {
  ops: Array<{ name: string; type: "query" | "mutation" }>;
  selection: Record<string, string>;
  methods: Record<string, { args: string; ret: string }>;
  qb: Record<string, string[]>;
  interfaceNames: string[];
}

function parseBehavior(source: string): Behavior {
  const ops: Behavior["ops"] = [];
  for (const [constName, type] of [["Query", "query"], ["Mutation", "mutation"]] as const) {
    const m = source.match(
      new RegExp(`export const ${constName} = \\{([\\s\\S]*?)\\n\\} as const;`),
    );
    if (!m) continue;
    for (const line of m[1].split(/\r?\n/)) {
      const key = line.match(/^\s+(\w+)\s*:/);
      if (key) ops.push({ name: key[1], type });
    }
  }

  const selection: Record<string, string> = {};
  const selBlock = source.match(
    /export const operationSelection(?::\s*Record<string,\s*string>)?\s*=\s*\{([\s\S]*?)\n\} as const;/,
  );
  if (selBlock) {
    for (const line of selBlock[1].split(/\r?\n/)) {
      const mm = line.match(/^\s+'(\w+)': '(.*)',$/) ?? line.match(/^\s+(\w+): "(.*)",$/);
      if (mm) selection[mm[1]] = mm[2];
    }
  }

  const methods: Behavior["methods"] = {};
  const serviceRe = /export interface (\w+Service) \{([\s\S]*?)\n\}/g;
  let sm: RegExpExecArray | null;
  while ((sm = serviceRe.exec(source)) !== null) {
    for (const line of sm[2].split(/\r?\n/)) {
      const mm = line.match(/^\s+(\w+)\(args\?: (.+)\): (ChainablePromise<.+>);$/);
      if (mm) methods[mm[1]] = { args: mm[2], ret: mm[3] };
    }
  }

  const qb: Behavior["qb"] = {};
  const qbRe =
    /export class (\w+)QueryBuilder extends QueryBuilderBase<[\s\S]*?protected defaultFields\(\): string\[\] \{\s*return \[(.*?)\];/g;
  let qm: RegExpExecArray | null;
  while ((qm = qbRe.exec(source)) !== null) {
    qb[qm[1]] = [...qm[2].matchAll(/"(\w+)"/g)].map((x) => x[1]);
  }

  const interfaceNames: string[] = [];
  const ifaceRe = /export interface (\w+) \{/g;
  let im: RegExpExecArray | null;
  while ((im = ifaceRe.exec(source)) !== null) {
    if (!im[1].endsWith("Service")) interfaceNames.push(im[1]);
  }

  return { ops, selection, methods, qb, interfaceNames };
}

/** 返回 legacy → modern 的行为差异（只报告 legacy 侧缺失/变化；modern 新增 export 允许）。 */
function behaviorDiff(legacy: Behavior, modern: Behavior): string[] {
  const diffs: string[] = [];

  const modernOps = new Map(modern.ops.map((o) => [o.name, o.type]));
  for (const op of legacy.ops) {
    if (!modernOps.has(op.name)) diffs.push(`op missing: ${op.name}`);
    else if (modernOps.get(op.name) !== op.type) {
      diffs.push(`op kind changed: ${op.name} ${op.type} -> ${modernOps.get(op.name)}`);
    }
  }

  for (const [op, legacySelection] of Object.entries(legacy.selection)) {
    if (!(op in modern.selection)) diffs.push(`selection missing: ${op}`);
    else if (modern.selection[op] !== legacySelection) diffs.push(`selection changed: ${op}`);
  }

  for (const [op, legacySig] of Object.entries(legacy.methods)) {
    const modernSig = modern.methods[op];
    if (!modernSig) diffs.push(`method missing: ${op}`);
    else if (modernSig.args !== legacySig.args || modernSig.ret !== legacySig.ret) {
      diffs.push(`method signature changed: ${op} (${legacySig.args})->${legacySig.ret}`);
    }
  }

  for (const [entity, legacyFields] of Object.entries(legacy.qb)) {
    const modernFields = modern.qb[entity];
    if (!modernFields) diffs.push(`query builder missing: ${entity}`);
    else if (JSON.stringify(modernFields) !== JSON.stringify(legacyFields)) {
      diffs.push(`query builder defaultFields changed: ${entity}`);
    }
  }

  const modernIfaces = new Set(modern.interfaceNames);
  for (const name of legacy.interfaceNames) {
    if (!modernIfaces.has(name)) diffs.push(`interface missing: ${name}`);
  }

  return diffs;
}

async function buildModernTs(): Promise<{ ir: Awaited<ReturnType<typeof extractContractIR>>; ts: string }> {
  const ir = await extractContractIR({
    schemaText: readFileSync(fixture("schema.graphql"), "utf8"),
    apiContract: JSON.parse(readFileSync(fixture("api-contract.json"), "utf8")),
    errorCodes: JSON.parse(readFileSync(fixture("error-codes.json"), "utf8")),
    config: JSON.parse(readFileSync(fixture("tkwf-codegen.json"), "utf8")),
  });
  return { ir, ts: renderTsClient(ir) };
}

describe("S1.4 parity guardrail (legacy ts-client.g.ts vs IR output)", () => {
  it("is behavior-equivalent on same schema + api-contract (only additions allowed)", async () => {
    const legacy = parseBehavior(readFileSync(fixture("legacy.ts-client.g.ts"), "utf8"));
    const { ts } = await buildModernTs();
    const modern = parseBehavior(ts);

    expect(legacy.ops.length).toBeGreaterThan(0);
    expect(Object.keys(legacy.methods)).toHaveLength(5);
    expect(legacy.qb.PaymentLog).toEqual([
      "id",
      "amount",
      "paymentTime",
      "status",
      "remark",
      "tags",
    ]);
    expect(behaviorDiff(legacy, modern)).toEqual([]);

    // 新产物额外导出（G6）与复合 hash 头
    expect(ts).toContain("export const operationKinds:");
    expect(ts).toContain("export const operationVariableTypes:");
    expect(ts).toContain("// contractHash: sha256:");
  });

  it("guardrail can go red (detects selection / method signature / query builder drift)", async () => {
    const legacy = parseBehavior(readFileSync(fixture("legacy.ts-client.g.ts"), "utf8"));
    const { ts } = await buildModernTs();
    expect(behaviorDiff(legacy, parseBehavior(ts))).toEqual([]);

    const badSelection = parseBehavior(
      ts.replace(
        'loginByPassword: "success userName sessionKey isFromPersistentSource",',
        'loginByPassword: "success",',
      ),
    );
    expect(behaviorDiff(legacy, badSelection).some((d) => d.startsWith("selection changed: loginByPassword"))).toBe(true);

    const badMethod = parseBehavior(
      ts.replace(
        "listPaymentLogs(args?: ListPaymentLogsArgs): ChainablePromise<PaymentLog[]>;",
        "listPaymentLogs(args?: ListPaymentLogsArgs): ChainablePromise<unknown>;",
      ),
    );
    expect(behaviorDiff(legacy, badMethod).some((d) => d.startsWith("method signature changed: listPaymentLogs"))).toBe(true);

    const badQb = parseBehavior(ts.replace('return ["id", "amount", "paymentTime", "status", "remark", "tags"];', 'return ["id"];'));
    expect(behaviorDiff(legacy, badQb).some((d) => d.startsWith("query builder defaultFields changed: PaymentLog"))).toBe(true);
  });
});
