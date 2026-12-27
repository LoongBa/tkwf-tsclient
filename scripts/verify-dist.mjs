#!/usr/bin/env node
// verify-dist.mjs — publish-time gate for the built dist/ tree.
//
// Catches the v1.11.0 regression: TypeScript (moduleResolution: bundler) emitted
// extensionless relative imports such as `from "./domain-client-error"`, which
// pure Node ESM (bin/tkwf-contract, AdminWeb gen-ts-client) cannot resolve.
// `tsconfig.build.json` now builds with module/moduleResolution: nodenext, and
// this script verifies the *actual* dist output + pure-Node runtime imports.
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const failures = [];

function walk(dir, ext, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, ext, out);
    else if (entry.name.endsWith(ext)) out.push(full);
  }
  return out;
}

const required = ["index.js", "cli/tkwf-contract.js", "codegen/index.js"];
for (const rel of required) {
  if (!existsSync(join(dist, rel))) failures.push(`missing dist/${rel} (run npm run build first)`);
}

// 1) Static scan: every actual ESM import/export specifier in dist/**/*.js must
//    carry an explicit extension. Emitter template strings (`lines.push("...")`)
//    are skipped because they produce ArkTS source text, not runtime imports.
const SPECIFIER_RE =
  /\bfrom\s+["'](\.{1,2}\/[^"']+)["']|\bimport\s*\(\s*["'](\.{1,2}\/[^"']+)["']|\bimport\s+["'](\.{1,2}\/[^"']+)["']/g;
let scanned = 0;
if (existsSync(dist)) {
  for (const file of walk(dist, ".js")) {
    scanned++;
    const rel = relative(root, file).replace(/\\/g, "/");
    const lines = readFileSync(file, "utf8").split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^\s*(\*|\/\/)/.test(line) || line.trimStart().startsWith("lines.push(")) continue;
      SPECIFIER_RE.lastIndex = 0;
      let m;
      while ((m = SPECIFIER_RE.exec(line)) !== null) {
        const spec = m[1] ?? m[2] ?? m[3];
        if (!/\.(js|json)$/.test(spec)) {
          failures.push(`${rel}:${i + 1}: extensionless relative import "${spec}"`);
        }
      }
    }
  }
}

// 2) Runtime smoke: CLI must run under plain Node (no tsx / bundler loader).
const cli = join(dist, "cli", "tkwf-contract.js");
if (existsSync(cli)) {
  const run = spawnSync(process.execPath, [cli, "--help"], { encoding: "utf8" });
  const output = `${run.stdout ?? ""}\n${run.stderr ?? ""}`;
  if (!output.includes("用法: tkwf-contract")) {
    failures.push(`CLI smoke failed (exit ${run.status}): ${output.trim().split(/\r?\n/).slice(0, 4).join(" | ")}`);
  }
}

// 3) Runtime smoke: main entry + codegen entry import cleanly as pure ESM.
for (const rel of ["index.js", "codegen/index.js"]) {
  const target = join(dist, rel);
  if (!existsSync(target)) continue;
  try {
    const mod = await import(pathToFileURL(target).href);
    if (Object.keys(mod).length === 0) failures.push(`dist/${rel} exports nothing`);
  } catch (err) {
    failures.push(`import dist/${rel} failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

if (failures.length > 0) {
  console.error("[verify-dist] FAIL:");
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`[verify-dist] OK (${scanned} dist/*.js files, explicit ESM specifiers + pure-Node CLI/import smoke passed)`);
