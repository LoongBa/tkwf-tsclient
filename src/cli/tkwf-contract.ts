#!/usr/bin/env node
// v4.10.169 (ADR150 / S1): tkwf-contract CLI —— 契约抽取 + 发射 + 漂移门禁
// 用法：
//   tkwf-contract extract --schema <file> --api-contract <file> --error-codes <file> \
//     [--config <file>] [--domain <name>] --out <file> [--check]
//   tkwf-contract emit --ir <contract.ir.json> [--out <ts-client.g.ts>] [--doc-out <GraphQL_Api.md>] [--check]
//   tkwf-contract error-codes --error-codes <file> --out <file> [--check]
import { readFileSync, writeFileSync, existsSync, mkdirSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  extractContractIR,
  renderTsErrorCodes,
  renderTsClient,
  renderGraphQLApiDoc,
  type ContractIR,
} from "../codegen/index.js";

interface CommandOptionSpec {
  value: string[];
  flag: string[];
  required: string[];
}

// S1 审核 MINOR-4: 选项白名单（未知选项/拼错如 --doc_out 硬失败）+ 重复选项硬失败
const COMMAND_OPTIONS: Record<string, CommandOptionSpec> = {
  extract: {
    value: ["schema", "api-contract", "error-codes", "out", "config", "domain"],
    flag: ["check"],
    required: ["schema", "api-contract", "error-codes", "out"],
  },
  emit: {
    value: ["ir", "out", "doc-out"],
    flag: ["check"],
    required: ["ir"],
  },
  "error-codes": {
    value: ["error-codes", "out"],
    flag: ["check"],
    required: ["error-codes", "out"],
  },
};

function parseOptions(command: string, args: string[]): Map<string, string | boolean> {
  const spec = COMMAND_OPTIONS[command];
  const allowedValues = new Set(spec.value);
  const allowedFlags = new Set(spec.flag);
  const out = new Map<string, string | boolean>();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith("--")) throw new Error(`[tkwf-contract] 未知参数：${arg}`);
    const key = arg.slice(2);
    if (!key) throw new Error("[tkwf-contract] 非法选项：--");
    if (out.has(key)) throw new Error(`[tkwf-contract] 重复选项：--${key}`);
    if (allowedFlags.has(key)) {
      out.set(key, true);
    } else if (allowedValues.has(key)) {
      const value = args[++i];
      if (value === undefined || value.startsWith("--") || !value.trim()) {
        throw new Error(`[tkwf-contract] 选项 --${key} 缺少值。`);
      }
      out.set(key, value);
    } else {
      throw new Error(`[tkwf-contract] 命令 ${command} 不支持选项 --${key}（允许：${[...spec.value, ...spec.flag].map((k) => "--" + k).join(" ")}）`);
    }
  }
  for (const req of spec.required) {
    if (typeof out.get(req) !== "string") throw new Error(`[tkwf-contract] 缺少必填选项 --${req}。`);
  }
  return out;
}

function requireOption(opts: Map<string, string | boolean>, key: string): string {
  const v = opts.get(key);
  if (typeof v !== "string" || !v.trim()) throw new Error(`[tkwf-contract] 缺少必填选项 --${key}。`);
  return v;
}

function readJson(file: string, label: string): unknown {
  if (!existsSync(file)) throw new Error(`[tkwf-contract] ${label} 文件不存在：${file}`);
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    throw new Error(`[tkwf-contract] ${label} JSON 解析失败（${file}）：${(err as Error).message}`);
  }
}

function writeOutput(outPath: string, content: string, check: boolean): void {
  if (check) {
    if (!existsSync(outPath)) throw new Error(`[tkwf-contract] --check 失败：产物不存在 ${outPath}`);
    const existing = readFileSync(outPath, "utf8");
    if (existing !== content) {
      throw new Error(`[tkwf-contract] --check 失败：产物与输入漂移（请重跑生成并提交）→ ${outPath}`);
    }
    return;
  }
  const dir = dirname(outPath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(outPath, content, "utf8");
}

async function runExtract(args: string[]): Promise<void> {
  const opts = parseOptions("extract", args);
  const schemaPath = resolve(requireOption(opts, "schema"));
  const apiContractPath = resolve(requireOption(opts, "api-contract"));
  const errorCodesPath = resolve(requireOption(opts, "error-codes"));
  const outPath = resolve(requireOption(opts, "out"));
  const configPath = opts.get("config");
  const domain = opts.get("domain");

  if (!existsSync(schemaPath)) throw new Error(`[tkwf-contract] schema 文件不存在：${schemaPath}`);
  const schemaText = readFileSync(schemaPath, "utf8");
  const apiContract = readJson(apiContractPath, "api-contract") as never;
  const errorCodes = readJson(errorCodesPath, "error-codes") as never;
  const config = configPath ? readJson(resolve(String(configPath)), "config") : {};

  const ir = await extractContractIR({
    schemaText,
    apiContract,
    errorCodes,
    config: config as never,
    ...(typeof domain === "string" && domain.trim() ? { domain } : {}),
  });
  const check = opts.get("check") === true;
  writeOutput(outPath, JSON.stringify(ir, null, 2) + "\n", check);
  console.log(`[tkwf-contract] IR OK${check ? " (--check)" : ""}: ${ir.operations.length} operations, ${ir.types.length} types, ${ir.enums.length} enums, ${ir.queryableEntities.length} queryable entities → ${outPath}`);
}

function runEmit(args: string[]): void {
  const opts = parseOptions("emit", args);
  const irPath = resolve(requireOption(opts, "ir"));
  const outOpt = opts.get("out");
  const docOutOpt = opts.get("doc-out");
  const hasOut = typeof outOpt === "string" && outOpt.trim().length > 0;
  const hasDocOut = typeof docOutOpt === "string" && docOutOpt.trim().length > 0;
  if (!hasOut && !hasDocOut) {
    throw new Error("[tkwf-contract] emit 至少需要 --out 或 --doc-out 之一。");
  }
  const ir = readJson(irPath, "contract.ir") as ContractIR;
  const check = opts.get("check") === true;

  if (hasOut) {
    const outPath = resolve(outOpt as string);
    writeOutput(outPath, renderTsClient(ir), check);
    console.log(`[tkwf-contract] TS client OK: ${ir.operations.length} operations → ${outPath}${check ? " (--check)" : ""}`);
  }
  if (hasDocOut) {
    const docOutPath = resolve(docOutOpt as string);
    writeOutput(docOutPath, renderGraphQLApiDoc(ir), check);
    console.log(`[tkwf-contract] GraphQL_Api.md OK → ${docOutPath}${check ? " (--check)" : ""}`);
  }
}

function runErrorCodes(args: string[]): void {
  const opts = parseOptions("error-codes", args);
  const errorCodesPath = resolve(requireOption(opts, "error-codes"));
  const outPath = resolve(requireOption(opts, "out"));
  const errorCodes = readJson(errorCodesPath, "error-codes") as never;
  const ts = renderTsErrorCodes(errorCodes);
  const check = opts.get("check") === true;
  writeOutput(outPath, ts, check);
  console.log(`[tkwf-contract] TS error-codes OK${check ? " (--check)" : ""} → ${outPath}`);
}

export async function runCli(argv: string[]): Promise<void> {
  const [command, ...rest] = argv;
  if (command === "extract") {
    await runExtract(rest);
  } else if (command === "emit") {
    runEmit(rest);
  } else if (command === "error-codes") {
    runErrorCodes(rest);
  } else {
    throw new Error("用法: tkwf-contract <extract|emit|error-codes> ...");
  }
}

function canonicalPath(path: string): string {
  let real = path;
  try {
    real = realpathSync(path);
  } catch {
    real = resolve(path);
  }
  const normalized = real.replace(/\\/g, "/");
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

// 通过 node_modules 链接（junction/symlink）调用时 argv[1] 与 import.meta.url 规范路径可能不同
const isDirectRun =
  process.argv[1] !== undefined &&
  canonicalPath(process.argv[1]) === canonicalPath(fileURLToPath(import.meta.url));
if (isDirectRun) {
  runCli(process.argv.slice(2)).catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
