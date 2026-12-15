/*
 * @scenario-id monoatlas-analyzer-workspace-migration-executor
 * @targets package:analyzer
 * @scenario reanalyzes imports and observes their new targets after apply in the same process
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: reanalyzes imports and observes their new targets after apply in the same process
 */

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { canonicalJson } from "#src/features/architecture/domain/canonical-json.js";
import { linkWorkspaceNodeModules } from "#tests/support/link-workspace-node-modules.js";
import { analyzeRepository, applyRepositoryChangePlan } from "@monoatlas/analyzer";
import { planRepositoryChange, recoverRepositoryChangePlan, seedWorkspace } from "@monoatlas/analyzer/workspace";


const roots: string[] = [];
const api = "client/src/features/orders/infrastructure/api";
const appScope = { kind: "application", applicationId: "client" };

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-migration-executor-"));
  roots.push(root);
  seedWorkspace(root, { featureName: "orders", applications: { client: { kind: "react-client", root: "client" } }, architecture: { extensions: { "backend-integration": true } } });
  linkWorkspaceNodeModules(root);
  return root;
}

function planFor(root: string, importer = `${api}/client.ts`) {
  const source = `${api}/fetch.ts`;
  fs.mkdirSync(path.dirname(path.join(root, source)), { recursive: true });
  fs.writeFileSync(path.join(root, source), "export const fetchData = (): number => 42;\n");
  fs.writeFileSync(path.join(root, importer),
    'import { fetchData } from "@/features/orders/infrastructure/api/fetch.js";\nexport const invoke = (): number => fetchData();\n');
  fs.chmodSync(path.join(root, source), 0o640);
  fs.chmodSync(path.join(root, importer), 0o604);
  return planRepositoryChange({ root, change: {
    kind: "organize-api", scope: appScope, feature: "orders", decisions: { "api-operations": "read-write" },
    moves: [{ from: source, to: `${api}/read/fetch.ts` }],
  } });
}

function activeJournalStatus(contents: string): string {
  const parsed = JSON.parse(contents) as unknown;
  if (typeof parsed !== "object" || parsed === null || !("status" in parsed) || typeof parsed.status !== "string") {
    throw new TypeError("Migration journal has no status string.");
  }
  return parsed.status;
}

async function interruptDuringSourceBackup(root: string, plan: ReturnType<typeof planFor>, source: string, point: string) {
  const entry = fileURLToPath(new URL("../../../dist/index.js", import.meta.url));
  const sourcePath = path.join(root, source);
  const backup = path.join(root, `.monoatlas/changes/${plan.id.slice(7)}-${plan.operations.filter((op) => op.kind === "create-directory").length + plan.operations.filter((op) => ["create-file", "update-file", "move-file"].includes(op.kind)).length}.stage`);
  const script = `import fs from 'node:fs'; const original = fs.unlinkSync; fs.unlinkSync = (target) => { if (target === ${JSON.stringify(sourcePath)} && ${JSON.stringify(point)} === 'after-link' && fs.existsSync(${JSON.stringify(backup)})) process.exit(71); const result = original(target); if (target === ${JSON.stringify(sourcePath)} && ${JSON.stringify(point)} === 'after-unlink') process.exit(71); return result; }; const api = await import(${JSON.stringify(entry)}); await api.applyRepositoryChangePlan({ root: ${JSON.stringify(root)}, plan: ${JSON.stringify(plan)} });`;
  const child = spawn(globalThis.process.execPath, ["--input-type=module"], { stdio: ["pipe", "pipe", "pipe"] });
  child.stdin.end(script);
  let stderr = "";
  child.stderr.on("data", (data) => { stderr += data; });
  const exit = await new Promise((resolve, reject) => { child.on("error", reject); child.on("exit", resolve); });
  expect(stderr).toBe("");
  expect(exit).toBe(71);
}

async function interruptAfterDestinationPublish(root: string, plan: ReturnType<typeof planFor>, destination: string) {
  const entry = fileURLToPath(new URL("../../../dist/index.js", import.meta.url));
  const destinationPath = path.join(root, destination);
  const script = "import fs from 'node:fs'; const original = fs.linkSync; fs.linkSync = (from, to) => { original(from, to); if (to === " +
    JSON.stringify(destinationPath) + ") process.exit(71); }; const api = await import(" + JSON.stringify(entry) +
    "); await api.applyRepositoryChangePlan({ root: " + JSON.stringify(root) + ", plan: " + JSON.stringify(plan) + " });";
  const child = spawn(globalThis.process.execPath, ["--input-type=module"], { stdio: ["pipe", "pipe", "pipe"] });
  child.stdin.end(script);
  let stderr = "";
  child.stderr.on("data", (data) => { stderr += data; });
  const exit = await new Promise((resolve, reject) => { child.on("error", reject); child.on("exit", resolve); });
  expect(stderr).toBe("");
  expect(exit).toBe(71);
}

async function interruptDuringFinalization(root: string, plan: ReturnType<typeof planFor>) {
  const entry = fileURLToPath(new URL("../../../dist/index.js", import.meta.url));
  const directories = plan.operations.filter((op) => op.kind === "create-directory").length;
  const writes = plan.operations.filter((op) => ["create-file", "update-file", "move-file"].includes(op.kind)).length;
  const removeIndex = directories + writes;
  const backup = path.join(root, `.monoatlas/changes/${plan.id.slice(7)}-${removeIndex}.stage`);
  const script = `import fs from 'node:fs'; const original = fs.unlinkSync; fs.unlinkSync = (target) => { if (target === ${JSON.stringify(backup)}) process.exit(71); return original(target); }; const api = await import(${JSON.stringify(entry)}); await api.applyRepositoryChangePlan({ root: ${JSON.stringify(root)}, plan: ${JSON.stringify(plan)} });`;
  const child = spawn(globalThis.process.execPath, ["--input-type=module"], { stdio: ["pipe", "pipe", "pipe"] });
  child.stdin.end(script);
  let stderr = "";
  child.stderr.on("data", (data) => { stderr += data; });
  const exit = await new Promise((resolve, reject) => { child.on("error", reject); child.on("exit", resolve); });
  expect(stderr).toBe("");
  expect(exit).toBe(71);
  return backup;
}

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("applying reviewed API moves", () => {
  it("reanalyzes imports and observes their new targets after apply in the same process", async () => {
    const root = fixture();
    const plan = planFor(root);
    const before = await analyzeRepository({ root, command: "repo" });
    expect(before.errors).toEqual([]);
    expect(before.diagnostics.filter((item) => item.ruleId === "TEST-002")).toEqual([]);

    const applied = await applyRepositoryChangePlan({ root, plan });
    expect(applied).toMatchObject({ ok: true, status: "completed", verification: { status: "passed" } });
    const after = await analyzeRepository({ root, command: "repo" });
    expect(after.errors).toEqual([]);
    expect(after.diagnostics).toEqual(before.diagnostics);

    // A new planning observation must resolve the moved dependency, not its old path.
    const next = planRepositoryChange({ root, change: {
      kind: "organize-api", scope: appScope, feature: "orders", decisions: { "api-operations": "read-write" },
    } });
    expect(next.impact.imports).toContainEqual(expect.objectContaining({
      path: `${api}/client.ts`, target: `${api}/read/fetch.ts`, status: "resolved",
    }));
  }, 90_000);

  it("creates destinations before removing sources, preserves modes, and detects a reappearing source", async () => {
    const root = fixture();
    const source = `${api}/fetch.ts`;
    const destination = `${api}/read/fetch.ts`;
    const plan = planFor(root);
    expect(plan).toMatchObject({ status: "reviewable", blockers: [], tasks: [] });
    expect(plan.operations).toContainEqual(expect.objectContaining({ kind: "move-file", path: source, to: destination }));
    expect(plan.operations).toContainEqual(expect.objectContaining({ kind: "update-file", path: `${api}/client.ts` }));

    const result = await applyRepositoryChangePlan({ root, plan });
    expect(result).toMatchObject({ ok: true, status: "completed", verification: { status: "passed" } });
    expect(fs.existsSync(path.join(root, source))).toBe(false);
    expect(fs.readFileSync(path.join(root, destination), "utf8")).toBe("export const fetchData = (): number => 42;\n");
    expect(fs.statSync(path.join(root, destination)).mode & 0o777).toBe(0o640);
    expect(fs.readFileSync(path.join(root, `${api}/client.ts`), "utf8")).toContain("@/features/orders/infrastructure/api/read/fetch.js");
    expect(fs.statSync(path.join(root, `${api}/client.ts`)).mode & 0o777).toBe(0o604);

    fs.chmodSync(path.join(root, destination), 0o600);
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({
      ok: false, issues: [expect.objectContaining({ code: "applied-state-changed", path: destination })],
    });
    fs.chmodSync(path.join(root, destination), 0o640);
    fs.writeFileSync(path.join(root, source), "later source work\n");
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({
      ok: false, issues: [expect.objectContaining({ code: "applied-state-changed", path: source })],
    });
    expect(fs.readFileSync(path.join(root, source), "utf8")).toBe("later source work\n");
  }, 30000);

  it.each(["after-link", "after-unlink"])("restores the original source inode after interruption %s", async (point) => {
    const root = fixture();
    const source = `${api}/fetch.ts`;
    const sourcePath = path.join(root, source);
    const plan = planFor(root);
    const original = fs.statSync(sourcePath);
    await interruptDuringSourceBackup(root, plan, source, point);

    expect(fs.existsSync(sourcePath)).toBe(point === "after-link");
    expect(fs.existsSync(path.join(root, `${api}/read/fetch.ts`))).toBe(true);
    expect(recoverRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "rolled-back" });
    const restored = fs.statSync(sourcePath);
    expect({ dev: restored.dev, ino: restored.ino }).toEqual({ dev: original.dev, ino: original.ino });
    expect(fs.readFileSync(sourcePath, "utf8")).toBe("export const fetchData = (): number => 42;\n");
    expect(fs.existsSync(path.join(root, `${api}/read/fetch.ts`))).toBe(false);
  }, 30000);

  it("does not overwrite a colliding source backup stage", async () => {
    const root = fixture();
    const source = `${api}/fetch.ts`;
    const plan = planFor(root);
    const directories = plan.operations.filter((op) => op.kind === "create-directory").length;
    const writes = plan.operations.filter((op) => ["create-file", "update-file", "move-file"].includes(op.kind)).length;
    const backup = path.join(root, `.monoatlas/changes/${plan.id.slice(7)}-${directories + writes}.stage`);
    fs.mkdirSync(path.dirname(backup), { recursive: true });
    fs.writeFileSync(backup, "user-owned collision\n");

    const result = await applyRepositoryChangePlan({ root, plan });
    expect(result).toMatchObject({ ok: false, status: "recovery-required" });
    expect(fs.readFileSync(backup, "utf8")).toBe("user-owned collision\n");
    expect(fs.existsSync(path.join(root, source))).toBe(true);
  }, 30000);

  it("rolls back safely when the source backup link fails across filesystems", async () => {
    const root = fixture();
    const source = `${api}/fetch.ts`;
    const sourcePath = path.join(root, source);
    const plan = planFor(root);
    const original = fs.statSync(sourcePath);
    const entry = fileURLToPath(new URL("../../../dist/index.js", import.meta.url));
    const script = `import fs from 'node:fs'; const source = ${JSON.stringify(sourcePath)}; const link = fs.linkSync; fs.linkSync = (from, to) => { if (from === source && to.endsWith('.stage')) { const error = new Error('cross-device source backup'); error.code = 'EXDEV'; throw error; } return link(from, to); }; const api = await import(${JSON.stringify(entry)}); const result = await api.applyRepositoryChangePlan({ root: ${JSON.stringify(root)}, plan: ${JSON.stringify(plan)} }); process.exit(result.status === 'rolled-back' && result.issues.some((item) => item.code === 'write-failed') ? 0 : 72);`;
    const child = spawn(globalThis.process.execPath, ["--input-type=module"], { stdio: ["pipe", "pipe", "pipe"] });
    child.stdin.end(script);
    let stderr = "";
    child.stderr.on("data", (data) => { stderr += data; });
    const exit = await new Promise((resolve, reject) => { child.on("error", reject); child.on("exit", resolve); });
    expect(stderr).toBe("");
    expect(exit).toBe(0);

    const restored = fs.statSync(sourcePath);
    expect({ dev: restored.dev, ino: restored.ino }).toEqual({ dev: original.dev, ino: original.ino });
    expect(fs.readFileSync(sourcePath, "utf8")).toBe("export const fetchData = (): number => 42;\n");
    expect(fs.existsSync(path.join(root, `${api}/read/fetch.ts`))).toBe(false);
    expect(fs.readFileSync(path.join(root, `${api}/client.ts`), "utf8")).toContain("/api/fetch.js");
    expect(fs.existsSync(path.join(root, ".monoatlas/changes/active.json"))).toBe(false);
  }, 30000);

  it("rechecks an applied migration without rewriting outputs and cleans its source backup on success", async () => {
    const root = fixture();
    const source = `${api}/fetch.ts`;
    const destination = `${api}/read/fetch.ts`;
    const importer = `${api}/client.ts`;
    const plan = planFor(root);
    fs.writeFileSync(path.join(root, ".monoatlas/index.js"), 'export default { name: "safe-extension" };\n');

    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "completed", verification: { status: "passed" } });
    expect(fs.existsSync(path.join(root, source))).toBe(false);
    const directories = plan.operations.filter((op) => op.kind === "create-directory").length;
    const writes = plan.operations.filter((op) => ["create-file", "update-file", "move-file"].includes(op.kind)).length;
    const backup = path.join(root, `.monoatlas/changes/${plan.id.slice(7)}-${directories + writes}.stage`);
    expect(fs.existsSync(backup)).toBe(false);
    const outputInodes = [destination, importer, ".monoatlas/config.yaml"].map((relative) => {
      const stat = fs.statSync(path.join(root, relative));
      return { dev: stat.dev, ino: stat.ino };
    });

    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "completed", alreadyApplied: true,
      verification: { status: "passed" } });
    const retryInodes = [destination, importer, ".monoatlas/config.yaml"].map((relative) => {
      const stat = fs.statSync(path.join(root, relative));
      return { dev: stat.dev, ino: stat.ino };
    });
    expect(retryInodes).toEqual(outputInodes);
    expect(fs.existsSync(backup)).toBe(false);
    expect(fs.existsSync(path.join(root, source))).toBe(false);
    expect(fs.statSync(path.join(root, importer)).mode & 0o777).toBe(0o604);
  }, 90_000);

  it.each(["move-file", "update-file"])("rejects a rehashed forged %s output", async (kind) => {
    const root = fixture();
    const plan = planFor(root);
    const operation = plan.operations.find((op) => op.kind === kind);
    if (!operation?.contents) throw new Error("Missing migration operation contents");
    operation.contents += "// forged output\n";
    const fingerprint = (value: string) => `sha256:${createHash("sha256").update(value).digest("hex")}`;
    operation.contentFingerprint = fingerprint(operation.contents);
    const body = Object.fromEntries(Object.entries(plan).filter(([key]) => key !== "id"));
    plan.id = fingerprint(canonicalJson(body));

    const result = await applyRepositoryChangePlan({ root, plan });
    expect(result.ok).toBe(false);
    expect(result.status).toBe("rejected");
    expect(fs.existsSync(path.join(root, `${api}/read/fetch.ts`))).toBe(false);
  }, 30000);

  it("preflights a pending importer edit before rolling back earlier destination writes", async () => {
    const root = fixture();
    const source = `${api}/fetch.ts`;
    const destination = `${api}/read/fetch.ts`;
    const importer = `${api}/z-client.ts`;
    const plan = planFor(root, importer);
    const original = fs.readFileSync(path.join(root, importer), "utf8");
    await interruptAfterDestinationPublish(root, plan, destination);
    expect(fs.existsSync(path.join(root, destination))).toBe(true);
    expect(fs.readFileSync(path.join(root, importer), "utf8")).toBe(original);

    fs.appendFileSync(path.join(root, importer), "// later importer edit\n");
    const recovery = recoverRepositoryChangePlan({ root, plan });
    expect(recovery).toMatchObject({ ok: false, status: "recovery-required",
      issues: [expect.objectContaining({ code: "recovery-conflict", path: importer })] });
    expect(fs.existsSync(path.join(root, source))).toBe(true);
    expect(fs.existsSync(path.join(root, destination))).toBe(true);
    expect(fs.readFileSync(path.join(root, importer), "utf8")).toContain("// later importer edit");
  }, 30000);

  it("keeps completed migration recovery dry-runs read-only when finalization was interrupted", async () => {
    const root = fixture();
    const source = `${api}/fetch.ts`;
    const plan = planFor(root);
    const backup = await interruptDuringFinalization(root, plan);
    expect(activeJournalStatus(fs.readFileSync(path.join(root, ".monoatlas/changes/active.json"), "utf8"))).toBe("completed");
    expect(fs.existsSync(backup)).toBe(true);

    expect(recoverRepositoryChangePlan({ root, plan, dryRun: true })).toMatchObject({ ok: true, status: "dry-run" });
    expect(fs.existsSync(backup)).toBe(true);
    expect(recoverRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "already-completed" });
    expect(fs.existsSync(backup)).toBe(false);
    expect(fs.existsSync(path.join(root, source))).toBe(false);
  }, 30000);
});
