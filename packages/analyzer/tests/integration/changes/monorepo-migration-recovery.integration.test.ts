/*
 * @scenario-id monoatlas-analyzer-changes-monorepo-migration-recovery
 * @targets package:analyzer
 * @scenario restores exact user source and config after an interrupted extraction and recovers idempotently
 * @flow Open a temporary repository → plan or apply the declared change → inspect files and recovery evidence.
 * @expect The analyzer reports the verified result: restores exact user source and config after an interrupted extraction and recovers idempotently
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { afterEach, describe, expect, it } from "vitest";
import { stringify } from "yaml";

import { planRepositoryChange, recoverRepositoryChangePlan } from "@monoatlas/analyzer/workspace";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";

const roots: string[] = [];
const extraction = {
  kind: "extract-package",
  source: { kind: "application", id: "shop" },
  package: { packageId: "money", workspaceId: "money", name: "@shop/money", root: "packages/money",
    blueprint: "pure", distribution: "publishable", examples: false, consumers: ["shop"] },
  files: [{ from: "apps/shop/src/money.ts", to: "src/money.ts" }],
  entry: "apps/shop/src/money.ts",
};

function write(root: string, relative: string, contents: string) {
  const target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
  return target;
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-r8-migration-recovery-"));
  roots.push(root);
  const config = repositoryModelConfig({
    apps: [{ id: "shop", workspaceId: "shop", root: "apps/shop", units: [] }],
    servers: [], packages: [], unmanaged: [],
  });
  const originalConfig = stringify(config);
  const originalSource = "export const add = (a: number, b: number) => a + b;\n";
  write(root, ".monoatlas/config.yaml", originalConfig);
  write(root, "package.json", `${JSON.stringify({ name: "fixture", private: true, packageManager: "npm@10.0.0", workspaces: ["apps/*", "packages/*"] }, null, 2)}\n`);
  write(root, "apps/shop/package.json", `${JSON.stringify({ name: "@shop/client", private: true }, null, 2)}\n`);
  write(root, "tsconfig.json", `${JSON.stringify({ files: [], references: [{ path: "apps/shop" }] }, null, 2)}\n`);
  write(root, "apps/shop/tsconfig.json", `${JSON.stringify({ compilerOptions: { composite: true }, include: ["src"] }, null, 2)}\n`);
  write(root, "apps/shop/src/money.ts", originalSource);
  write(root, "apps/shop/src/consumer.ts", 'import { add } from "./money.js";\nexport const result = add(2, 3);\n');
  return { root, originalConfig, originalSource };
}

async function interruptAfterDestinationLink(root: string, plan: { operations: { kind: string; path: string }[] }) {
  const apiEntry = fileURLToPath(new URL("../../../dist/index.js", import.meta.url));
  const script = `import fs from 'node:fs';
const original = fs.linkSync;
fs.linkSync = (from, to) => { const result = original(from, to); if (to.endsWith('/packages/money/src/money.ts')) process.exit(71); return result; };
const api = await import(${JSON.stringify(pathToFileURL(apiEntry).href)});
await api.applyRepositoryChangePlan({ root: ${JSON.stringify(root)}, plan: ${JSON.stringify(plan)} });`;
  const child = spawn(process.execPath, ["--input-type=module"], { stdio: ["pipe", "pipe", "pipe"] });
  child.stdin.end(script);
  let stderr = "";
  child.stderr.on("data", (data) => { stderr += data; });
  const exit = await new Promise((resolve, reject) => { child.on("error", reject); child.on("exit", resolve); });
  expect(stderr).toBe("");
  expect(exit).toBe(71);
}

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("monorepo migration recovery", () => {
  it("restores exact user source and config after an interrupted extraction and recovers idempotently", async () => {
    const { root, originalConfig, originalSource } = fixture();
    const plan = planRepositoryChange({ root, change: extraction });
    expect(plan.blockers).toEqual([]);
    await interruptAfterDestinationLink(root, plan);

    const recovered = recoverRepositoryChangePlan({ root, plan });
    expect(recovered).toMatchObject({ ok: true, status: "rolled-back" });
    expect(recovered.issues).toEqual([]);
    expect(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8")).toBe(originalConfig);
    expect(fs.readFileSync(path.join(root, "apps/shop/src/money.ts"), "utf8")).toBe(originalSource);
    expect(fs.readFileSync(path.join(root, "apps/shop/src/consumer.ts"), "utf8")).toBe('import { add } from "./money.js";\nexport const result = add(2, 3);\n');
    expect(fs.existsSync(path.join(root, "packages/money/src/money.ts"))).toBe(false);
    expect(recoverRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true });
  }, 30000);

  it("preserves an edited transaction output and refuses recovery over the user's change", async () => {
    const { root } = fixture();
    const plan = planRepositoryChange({ root, change: extraction });
    expect(plan.blockers).toEqual([]);
    await interruptAfterDestinationLink(root, plan);
    const edited = "user-edited destination\n";
    fs.writeFileSync(path.join(root, "packages/money/src/money.ts"), edited);

    const recovered = recoverRepositoryChangePlan({ root, plan });
    expect(recovered.ok).toBe(false);
    expect(["recovery-required", "conflict", "rejected"]).toContain(recovered.status);
    expect(recovered.issues.length).toBeGreaterThan(0);
    expect(fs.readFileSync(path.join(root, "packages/money/src/money.ts"), "utf8")).toBe(edited);
    expect(fs.existsSync(path.join(root, ".monoatlas/changes/active.json"))).toBe(true);
  }, 30000);
});
