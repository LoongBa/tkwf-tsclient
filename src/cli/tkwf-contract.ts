#!/usr/bin/env node
// v4.10.169 (ADR150 / S1): tkwf-contract CLI —— 契约抽取 + 发射 + 漂移门禁
// v4.10.170 (ADR154): + ArkTS emitter (emit-arkts / emit-arkts-error-codes)
// 用法：
//   tkwf-contract extract --schema <file> --api-contract <file> --error-codes <file> \
//     [--config <file>] [--domain <name>] --out <file> [--check]
//   tkwf-contract emit --ir <contract.ir.json> [--out <ts-client.g.ts>] [--doc-out <GraphQL_Api.md>] [--check]
//   tkwf-contract emit-arkts --ir <contract.ir.json> --out <dir> [--check]
//   tkwf-contract emit-arkts-error-codes --error-codes <file> --out <file> [--check]
//   tkwf-contract error-codes --error-codes <file> --out <file> [--check]
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync, rmSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  extractContractIR,
  renderTsErrorCodes,
  renderTsClient,
  renderGraphQLApiDoc,
  renderArktsContract,
  renderArktsServerErrorCodes,
  type ContractIR,
  type ErrorCodesLike,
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
  "emit-arkts": {
    value: ["ir", "out"],
    flag: ["check"],
    required: ["ir", "out"],
  },
  "emit-arkts-error-codes": {
    value: ["error-codes", "out"],
    flag: ["check"],
    required: ["error-codes", "out"],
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
    ...(typeof domain === "string" ? { domain } : {}),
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

function runEmitArkts(args: string[]): void {
  const opts = parseOptions("emit-arkts", args);
  const irPath = resolve(requireOption(opts, "ir"));
  const outDir = resolve(requireOption(opts, "out"));
  const check = opts.get("check") === true;
  const ir = readJson(irPath, "contract.ir") as ContractIR;
  const files = renderArktsContract(ir);
  const names = Object.keys(files).sort();

  if (check) {
    if (!existsSync(outDir) || !statSync(outDir).isDirectory()) {
      throw new Error(`[tkwf-contract] emit-arkts --check 失败：输出目录不存在：${outDir}`);
    }
    const problems: string[] = [];
    for (const name of names) {
      const filePath = join(outDir, name);
      if (!existsSync(filePath) || !statSync(filePath).isFile()) {
        problems.push(`缺失 ${name}`);
        continue;
      }
      const actual = readFileSync(filePath, "utf8");
      if (actual !== files[name]) problems.push(`漂移 ${name}`);
    }
    const expectedSet = new Set(names);
    for (const name of readdirSync(outDir).sort()) {
      if (!name.endsWith(".ets") || expectedSet.has(name)) continue;
      if (statSync(join(outDir, name)).isFile()) problems.push(`多余文件 ${name}`);
    }
    if (problems.length > 0) {
      throw new Error(`[tkwf-contract] emit-arkts --check 失败（契约产物与 IR 不一致）：${problems.join("；")}`);
    }
    console.log(`[tkwf-contract] ArkTS contract OK (--check): ${names.length} files → ${outDir}`);
    return;
  }

  if (existsSync(outDir) && !statSync(outDir).isDirectory()) {
    throw new Error(`[tkwf-contract] emit-arkts 输出路径不是目录：${outDir}`);
  }
  const expectedSet = new Set(names);
  const foreign: string[] = [];
  const staleOwned: string[] = [];
  if (existsSync(outDir)) {
    for (const name of readdirSync(outDir).sort()) {
      if (!name.endsWith(".ets") || expectedSet.has(name)) continue;
      const filePath = join(outDir, name);
      if (!statSync(filePath).isFile()) continue;
      const head = readFileSync(filePath, "utf8").slice(0, 512);
      if (head.includes("GENERATED — DO NOT EDIT. generator=tkwf_arkts_codegen")) staleOwned.push(name);
      else foreign.push(name);
    }
  }
  if (foreign.length > 0) {
    throw new Error(`[tkwf-contract] emit-arkts：保留非本生成器生成的文件（未删除）：${foreign.join("、")}；请手工确认 --out 目录（未写入任何文件）`);
  }
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
  for (const name of names) writeFileSync(join(outDir, name), files[name], "utf8");
  for (const name of staleOwned) rmSync(join(outDir, name));
  if (staleOwned.length > 0) console.log(`[tkwf-contract] emit-arkts: 已清理过期生成物 ${staleOwned.join("、")}`);
  console.log(`[tkwf-contract] ArkTS contract OK: ${names.length} files → ${outDir}`);
}

function runEmitArktsErrorCodes(args: string[]): void {
  const opts = parseOptions("emit-arkts-error-codes", args);
  const errorCodesPath = resolve(requireOption(opts, "error-codes"));
  const outPath = resolve(requireOption(opts, "out"));
  const errorCodes = readJson(errorCodesPath, "error-codes") as ErrorCodesLike;
  const rendered = renderArktsServerErrorCodes(errorCodes);
  const check = opts.get("check") === true;
  writeOutput(outPath, rendered, check);
  console.log(`[tkwf-contract] ArkTS error-codes OK${check ? " (--check)" : ""} → ${outPath}`);
}

export async function runCli(argv: string[]): Promise<void> {
  const [command, ...rest] = argv;
  if (command === "extract") {
    await runExtract(rest);
  } else if (command === "emit") {
    runEmit(rest);
  } else if (command === "emit-arkts") {
    runEmitArkts(rest);
  } else if (command === "emit-arkts-error-codes") {
    runEmitArktsErrorCodes(rest);
  } else if (command === "error-codes") {
    runErrorCodes(rest);
  } else {
    throw new Error("用法: tkwf-contract <extract|emit|emit-arkts|emit-arkts-error-codes|error-codes> ...");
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
