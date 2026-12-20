// v4.10.169 (ADR150 / S1.3): IR → GraphQL_Api.md emitter（确定性，无时间戳/无启发式分组）
// 与旧 graphql-api-doc.ts 的区别：只读 contract.ir.json（权威 service / selection / types），
// 不调用 new Date()、不调用 determineDomain 启发式；--check 可做逐字节门禁。
import type { ContractIR, IrField, IrOperation } from "./extract.js";
import { buildScalarMap } from "./emit-ts.js";

const DEFAULT_IGNORED_FIELDS = ["isFromPersistentSource", "toDto"];

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function escapeCell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

function toTsType(
  gqlType: string,
  isList: boolean,
  isNonNull: boolean,
  listElemNonNull: boolean | undefined,
  scalarMap: Record<string, string>,
): string {
  const base = scalarMap[gqlType] ?? gqlType;
  let result: string;
  if (isList) {
    const elem = listElemNonNull ? base : `${base} | null`;
    result = `Array<${elem}>`;
  } else {
    result = base;
  }
  if (!isNonNull) result = `${result} | null`;
  return result;
}

function formatArgs(args: IrOperation["args"], scalarMap: Record<string, string>): string {
  if (args.length === 0) return "—";
  const fields = args.map((a) => {
    const tsType = toTsType(a.gqlType, a.isList, a.isNonNull, a.listElemNonNull, scalarMap);
    return `${a.name}${a.isNonNull ? "" : "?"}: ${tsType}`;
  });
  return `{ ${fields.join("; ")} }`;
}

function statusShort(ir: ContractIR, op: IrOperation): string {
  const configured = ir.exposureStatus?.[op.field];
  switch (configured) {
    case "unexposed":
    case "missing":
      return "🔴";
    case "partial":
      return "🟡";
    default:
      return "✅";
  }
}

/**
 * 从 ContractIR 渲染前端/Agent 可读的 GraphQL_Api.md（确定性输出）。
 * @throws Error IR 缺关键字段（fail-loud）
 */
export function renderGraphQLApiDoc(ir: ContractIR): string {
  if (!ir || ir.irSchemaVersion !== 1) {
    throw new Error("[tkwf-contract] 不支持的 IR（irSchemaVersion 必须为 1）。");
  }
  if (!Array.isArray(ir.operations) || !Array.isArray(ir.types)) {
    throw new Error("[tkwf-contract] IR 缺少 operations/types，无法渲染 GraphQL_Api.md。");
  }
  if (typeof ir.contractHash !== "string" || !ir.contractHash.trim()) {
    throw new Error("[tkwf-contract] IR 缺少 contractHash（请重新 extract）。");
  }

  const scalarMap = buildScalarMap(ir);
  const doc = ir.doc ?? {};
  const domainName = doc.domainName ?? ir.domain ?? "GraphQL";
  const ignoredFields = new Set(doc.ignoredFields ?? DEFAULT_IGNORED_FIELDS);

  const serviceMap = new Map<string, IrOperation[]>();
  for (const op of ir.operations) {
    if (!serviceMap.has(op.service)) serviceMap.set(op.service, []);
    serviceMap.get(op.service)!.push(op);
  }
  const serviceNames = [...serviceMap.keys()].sort(compareText);

  const typesByName = new Map(ir.types.map((t) => [t.name, t]));
  const referencedTypes = new Set<string>();
  for (const op of ir.operations) {
    if (op.returnType && !scalarMap[op.returnType]) referencedTypes.add(op.returnType);
  }
  const dtoFieldMap = new Map<string, IrField[]>();
  for (const typeName of referencedTypes) {
    const type = typesByName.get(typeName);
    if (!type || type.kind === "input") continue;
    dtoFieldMap.set(typeName, type.fields.filter((f) => !ignoredFields.has(f.name)));
  }

  const totalOps = ir.operations.length;
  const totalQuery = ir.operations.filter((o) => o.kind === "query").length;
  const totalMutation = ir.operations.filter((o) => o.kind === "mutation").length;
  const manifest = ir.manifest;

  const lines: string[] = [];
  lines.push(`# ${domainName} API 契约 — 前端/Agent 消费版`, "");
  lines.push("> 由 `@tkwf/tsclient` `tkwf-contract emit` 从 `contract.ir.json` 确定性生成（禁止手改）。");
  lines.push(`> contractHash: \`${ir.contractHash}\``);
  lines.push("");

  lines.push("## 生成清单", "");
  lines.push("| 项 | 值 |");
  lines.push("|----|-----|");
  lines.push(`| irSchemaVersion | ${ir.irSchemaVersion} |`);
  lines.push(`| contractHash | \`${ir.contractHash}\` |`);
  lines.push(`| schemaHash | \`${ir.schemaHash ?? ""}\` |`);
  if (manifest) {
    lines.push(`| sourceHashes.schema | \`${manifest.sourceHashes.schema}\` |`);
    lines.push(`| sourceHashes.apiContract | \`${manifest.sourceHashes.apiContract}\` |`);
    lines.push(`| sourceHashes.errorCodes | \`${manifest.sourceHashes.errorCodes}\` |`);
    lines.push(`| sourceHashes.config | \`${manifest.sourceHashes.config}\` |`);
  }
  lines.push(`| 操作数 | ${totalOps}（Query ${totalQuery} / Mutation ${totalMutation}） |`);
  lines.push(`| 类型数 | ${ir.types.length} |`);
  lines.push(`| 枚举数 | ${ir.enums.length} |`);
  lines.push(`| 可查询实体数 | ${ir.queryableEntities.length} |`);
  lines.push(`| 错误码数 | ${ir.errorCodes.length} |`);
  lines.push("");

  // ── 一、操作概览（按权威服务分组） ──
  lines.push("## 一、操作概览（按服务）", "");
  lines.push("| 服务 | Query 数 | Mutation 数 | 合计 |");
  lines.push("|---|:---:|:---:|:---:|");
  for (const serviceName of serviceNames) {
    const ops = serviceMap.get(serviceName)!;
    const q = ops.filter((o) => o.kind === "query").length;
    const m = ops.filter((o) => o.kind === "mutation").length;
    lines.push(`| ${serviceName} | ${q} | ${m} | ${q + m} |`);
  }
  lines.push(`| **合计** | **${totalQuery}** | **${totalMutation}** | **${totalOps}** |`);
  lines.push("");

  // ── 二、按服务操作清单（含 DTO 字段展开） ──
  lines.push("## 二、按服务操作清单", "");
  lines.push("| 服务 | GraphQL 操作 | 分类 | 说明 | 参数 (TS) | 返回 | 状态 |");
  lines.push("|---|---|---|---|---|---|---|");
  for (const serviceName of serviceNames) {
    for (const op of serviceMap.get(serviceName)!) {
      const desc = escapeCell(doc.descriptions?.[op.field] ?? op.description ?? "");
      const params = escapeCell(formatArgs(op.args, scalarMap));
      const retType = scalarMap[op.returnType] ? op.returnType : `\`${op.returnType}\``;
      const status = statusShort(ir, op);
      lines.push(
        `| ${serviceName} | \`${op.field}\` | ${op.kind === "query" ? "Query" : "Mutation"} | ${desc} | ${params} | ${retType} | ${status} |`,
      );
      if (!scalarMap[op.returnType]) {
        const fields = dtoFieldMap.get(op.returnType);
        if (fields) {
          for (const f of fields) {
            const tsType = toTsType(f.gqlType, f.isList, f.isNonNull, f.listElemNonNull, scalarMap);
            const fieldRef = f.isScalar ? tsType : `\`${f.gqlType}\``;
            lines.push(`| | ⤷ \`${f.name}\`: ${fieldRef} | | | | | |`);
          }
        }
      }
    }
  }
  lines.push("");

  // ── 三、DTO 字段速查 ──
  lines.push("## 三、DTO 字段速查", "");
  if (dtoFieldMap.size === 0) {
    lines.push("（无 DTO 引用）");
  } else {
    lines.push("| DTO | 关键字段 |");
    lines.push("|-----|---------|");
    for (const [typeName, fields] of dtoFieldMap) {
      const fieldNames = fields.map((f) => {
        if (f.isScalar) return f.name;
        return `${f.name} → 见 \`${f.gqlType}\``;
      });
      lines.push(`| \`${typeName}\` | ${escapeCell(fieldNames.join(", "))} |`);
    }
  }
  lines.push("");

  // ── 四、暴露状态与缺口 ──
  lines.push("## 四、暴露状态与缺口", "");
  lines.push("| 操作 | 契约来源 | 问题 | 阻塞页面 |");
  lines.push("|------|---------|------|---------|");
  let hasGap = false;
  const exposureEntries = Object.keys(ir.exposureStatus ?? {})
    .sort(compareText)
    .map((name) => [name, ir.exposureStatus![name]] as const);
  for (const [opName, status] of exposureEntries) {
    if (status === "exposed") continue;
    hasGap = true;
    const op = ir.operations.find((o) => o.field === opName);
    const source = op ? `schema（${op.kind}）` : "schema";
    const problem = status === "unexposed"
      ? "🔴 契约在未暴露"
      : status === "missing"
        ? "🔴 缺失"
        : status === "partial"
          ? "🟡 部分暴露"
          : `🔴 ${status}`;
    const blocked = doc.blockingPages?.[opName] ?? "—";
    lines.push(`| \`${opName}\` | ${source} | ${problem} | ${blocked} |`);
  }
  if (!hasGap) {
    lines.push("| — | — | ✅ 全部已注册 | — |");
  }
  lines.push("");

  // ── 五、页面→操作映射 ──
  lines.push("## 五、页面→操作映射", "");
  if (doc.pageMapping && Object.keys(doc.pageMapping).length > 0) {
    lines.push("| 页面路由 | 使用操作 |");
    lines.push("|---------|---------|");
    for (const [route, ops] of Object.entries(doc.pageMapping)) {
      lines.push(`| \`${route}\` | ${ops.map((o) => `\`${o}\``).join(", ")} |`);
    }
  } else {
    lines.push("> 待补充（在消费方 `tkwf-codegen.json` 的 `doc.pageMapping` 中配置）");
  }
  lines.push("");

  return lines.join("\n") + "\n";
}
