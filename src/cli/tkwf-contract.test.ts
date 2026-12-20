// v4.10.169 (ADR150 / S1.3): tkwf-contract CLI 正/负路径（extract / emit / error-codes / --check）
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCli } from "./tkwf-contract";

const fixture = (name: string): string =>
  fileURLToPath(new URL(`../../test-fixtures/parity/${name}`, import.meta.url));

let root: string;
let logSpy: ReturnType<typeof vi.spyOn>;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "tkwf-contract-"));
  logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
});

afterAll(() => {
  logSpy.mockRestore();
  rmSync(root, { recursive: true, force: true });
});

interface CaseFiles {
  dir: string;
  schema: string;
  apiContract: string;
  errorCodes: string;
  config: string;
  ir: string;
  ts: string;
  doc: string;
}

function prepareCase(name: string): CaseFiles {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  const schema = join(dir, "schema.graphql");
  const apiContract = join(dir, "api-contract.json");
  const errorCodes = join(dir, "error-codes.json");
  const config = join(dir, "tkwf-codegen.json");
  writeFileSync(schema, readFileSync(fixture("schema.graphql"), "utf8"), "utf8");
  writeFileSync(apiContract, readFileSync(fixture("api-contract.json"), "utf8"), "utf8");
  writeFileSync(errorCodes, readFileSync(fixture("error-codes.json"), "utf8"), "utf8");
  writeFileSync(config, readFileSync(fixture("tkwf-codegen.json"), "utf8"), "utf8");
  return {
    dir,
    schema,
    apiContract,
    errorCodes,
    config,
    ir: join(dir, "contract.ir.json"),
    ts: join(dir, "ts-client.g.ts"),
    doc: join(dir, "GraphQL_Api.md"),
  };
}

describe("tkwf-contract CLI (extract / emit / --check)", () => {
  it("extract positive + --check; schema / api-contract / config drift each turns red", async () => {
    const files = prepareCase("extract");
    const baseArgs = [
      "extract",
      "--schema", files.schema,
      "--api-contract", files.apiContract,
      "--error-codes", files.errorCodes,
      "--config", files.config,
      "--out", files.ir,
    ];
    await runCli(baseArgs);
    expect(existsSync(files.ir)).toBe(true);
    await expect(runCli([...baseArgs, "--check"])).resolves.toBeUndefined();

    const originals = {
      schema: readFileSync(files.schema, "utf8"),
      apiContract: readFileSync(files.apiContract, "utf8"),
      config: readFileSync(files.config, "utf8"),
    };

    // 改 schema → 红
    writeFileSync(files.schema, originals.schema + "\n# drift\n", "utf8");
    await expect(runCli([...baseArgs, "--check"])).rejects.toThrow(/--check 失败/);
    writeFileSync(files.schema, originals.schema, "utf8");

    // 改 api-contract → 红
    const ac = JSON.parse(originals.apiContract) as {
      controllers: Array<{ methods: Array<{ restRoute?: string }> }>;
    };
    ac.controllers[0].methods[0].restRoute = "/ping-drifted";
    writeFileSync(files.apiContract, JSON.stringify(ac, null, 2), "utf8");
    await expect(runCli([...baseArgs, "--check"])).rejects.toThrow(/--check 失败/);
    writeFileSync(files.apiContract, originals.apiContract, "utf8");

    // 改 config（doc 配置）→ 红
    const cfg = JSON.parse(originals.config) as { doc: Record<string, unknown> };
    cfg.doc.domainName = "Drifted Domain";
    writeFileSync(files.config, JSON.stringify(cfg, null, 2), "utf8");
    await expect(runCli([...baseArgs, "--check"])).rejects.toThrow(/--check 失败/);
    writeFileSync(files.config, originals.config, "utf8");

    // 恢复后重新通过
    await expect(runCli([...baseArgs, "--check"])).resolves.toBeUndefined();
  });

  it("emit positive + --check; artifact / IR drift and missing output turn red", async () => {
    const files = prepareCase("emit");
    await runCli([
      "extract",
      "--schema", files.schema,
      "--api-contract", files.apiContract,
      "--error-codes", files.errorCodes,
      "--config", files.config,
      "--out", files.ir,
    ]);

    // 未指定 --out / --doc-out → fail-loud
    await expect(runCli(["emit", "--ir", files.ir])).rejects.toThrow(/至少需要 --out 或 --doc-out/);

    // 产物不存在时 --check → 红
    await expect(
      runCli(["emit", "--ir", files.ir, "--out", files.ts, "--doc-out", files.doc, "--check"]),
    ).rejects.toThrow(/产物不存在/);

    await runCli(["emit", "--ir", files.ir, "--out", files.ts, "--doc-out", files.doc]);
    expect(existsSync(files.ts)).toBe(true);
    expect(existsSync(files.doc)).toBe(true);
    await expect(
      runCli(["emit", "--ir", files.ir, "--out", files.ts, "--doc-out", files.doc, "--check"]),
    ).resolves.toBeUndefined();

    // 改生成物（逐字节门禁）→ 红
    const tsOriginal = readFileSync(files.ts, "utf8");
    writeFileSync(files.ts, tsOriginal + "\n// tampered\n", "utf8");
    await expect(
      runCli(["emit", "--ir", files.ir, "--out", files.ts, "--doc-out", files.doc, "--check"]),
    ).rejects.toThrow(/--check 失败/);
    writeFileSync(files.ts, tsOriginal, "utf8");

    const docOriginal = readFileSync(files.doc, "utf8");
    writeFileSync(files.doc, docOriginal + "\n<!-- tampered -->\n", "utf8");
    await expect(
      runCli(["emit", "--ir", files.ir, "--out", files.ts, "--doc-out", files.doc, "--check"]),
    ).rejects.toThrow(/--check 失败/);
    writeFileSync(files.doc, docOriginal, "utf8");

    // 改 IR（contractHash / selection）→ 红
    const irOriginal = readFileSync(files.ir, "utf8");
    const ir = JSON.parse(irOriginal) as { operations: Array<{ selection?: string }> };
    ir.operations[0].selection = `${ir.operations[0].selection ?? "id"} tampered`;
    writeFileSync(files.ir, JSON.stringify(ir, null, 2) + "\n", "utf8");
    await expect(
      runCli(["emit", "--ir", files.ir, "--out", files.ts, "--doc-out", files.doc, "--check"]),
    ).rejects.toThrow(/--check 失败/);
    writeFileSync(files.ir, irOriginal, "utf8");
    await expect(
      runCli(["emit", "--ir", files.ir, "--out", files.ts, "--doc-out", files.doc, "--check"]),
    ).resolves.toBeUndefined();
  });

  it("error-codes positive + --check + drift red", async () => {
    const files = prepareCase("error-codes");
    const out = join(files.dir, "error-codes.ts");
    const args = ["error-codes", "--error-codes", files.errorCodes, "--out", out];
    await runCli(args);
    const text = readFileSync(out, "utf8");
    expect(text).toContain("// <auto-generated/>");
    expect(text).toContain('AuthRequired: "AUTH_REQUIRED"');
    expect(text).toContain("AUTH_REQUIRED: ErrorCodes.AuthRequired");
    await expect(runCli([...args, "--check"])).resolves.toBeUndefined();

    writeFileSync(out, text + "\n// drifted\n", "utf8");
    await expect(runCli([...args, "--check"])).rejects.toThrow(/--check 失败/);
  });

  it("S1 审核 MINOR-4: 选项白名单 / 重复 / 空值 / 必填缺失 fail-loud；--check 日志标注检查态", async () => {
    const files = prepareCase("cli-options");
    await expect(runCli(["emit", "--ir", files.ir, "--doc_out", files.doc])).rejects.toThrow(/不支持选项 --doc_out/);
    await expect(runCli(["emit", "--ir", files.ir, "--ir", files.ir])).rejects.toThrow(/重复选项：--ir/);
    await expect(runCli(["emit", "--ir", "   "])).rejects.toThrow(/缺少值/);
    await expect(runCli(["emit", "--"])).rejects.toThrow(/非法选项/);
    await expect(runCli(["error-codes", "--out", "x"])).rejects.toThrow(/缺少必填选项 --error-codes/);
    await expect(runCli(["unknown-cmd"])).rejects.toThrow(/用法/);

    const args = [
      "extract",
      "--schema", files.schema,
      "--api-contract", files.apiContract,
      "--error-codes", files.errorCodes,
      "--config", files.config,
      "--out", files.ir,
    ];
    await runCli(args);
    logSpy.mockClear();
    await runCli([...args, "--check"]);
    const logs = logSpy.mock.calls.map((c) => String(c[0]));
    expect(logs.some((l) => l.includes("IR OK (--check)"))).toBe(true);

    await runCli(["emit", "--ir", files.ir, "--out", files.ts, "--doc-out", files.doc]);
    logSpy.mockClear();
    await runCli(["emit", "--ir", files.ir, "--out", files.ts, "--doc-out", files.doc, "--check"]);
    const emitLogs = logSpy.mock.calls.map((c) => String(c[0]));
    expect(emitLogs.some((l) => l.includes("TS client OK") && l.includes("(--check)"))).toBe(true);
    expect(emitLogs.some((l) => l.includes("GraphQL_Api.md OK") && l.includes("(--check)"))).toBe(true);
  });
});
