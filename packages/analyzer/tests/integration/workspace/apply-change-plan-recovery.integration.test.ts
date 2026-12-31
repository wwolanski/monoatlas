/*
 * @scenario-id monoatlas-analyzer-workspace-apply-change-plan-recovery
 * @targets package:analyzer
 * @scenario recovers and serializes interrupted repository change plans
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer preserves user changes and restores interrupted operations safely
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";

import { editChangePlanConfig, writeVersion3ChangeFixture } from "#tests/support/change-plan-config.js";
import { linkWorkspaceNodeModules } from "#tests/support/link-workspace-node-modules.js";
import { applyRepositoryChangePlan } from "@monoatlas/analyzer";
import { planRepositoryChange, recoverRepositoryChangePlan, seedWorkspace } from "@monoatlas/analyzer/workspace";

import type { Writable } from "node:stream";

const roots: string[] = [];
const appScope = { kind: "application", applicationId: "client" };
function fixture(options: Parameters<typeof seedWorkspace>[1] = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-apply-"));
  roots.push(root);
  seedWorkspace(root, { featureName: "orders", applications: { client: { kind: "react-client", root: "client" } }, ...options,
    selection: { starters: true, ...options.selection } });
  writeVersion3ChangeFixture(root);
  linkWorkspaceNodeModules(root);
  return root;
}
type ClientConfig = {
  applications: { client: { architecture: { features: Record<string, { extensions: Record<string, boolean> }> }; rules: Record<string, object> } };
  tooling: { alias: string };
};
function editConfig(root: string, edit: (config: ClientConfig) => void) {
  editChangePlanConfig<ClientConfig>(root, edit);
}
function planFor(root: string, change = {}) {
  return planRepositoryChange({ root, change: { kind: "add-feature", feature: "billing", scope: appScope, ...change } });
}
type Snapshot = [string, string | Snapshot][];
function snapshot(root: string): Snapshot {
  return fs.readdirSync(root, { withFileTypes: true }).filter((entry) => entry.name !== "node_modules").sort((a, b) => a.name.localeCompare(b.name))
    .map((entry) => [entry.name, entry.isDirectory() ? snapshot(path.join(root, entry.name)) : fs.readFileSync(path.join(root, entry.name), "utf8")]);
}
async function interruptedProcess(root: string, plan: ReturnType<typeof planFor>, operation: "apply" | "recover", interception: string) {
  const entry = fileURLToPath(new URL(operation === "apply" ? "../../../dist/index.js" : "../../../dist/public/workspace.js", import.meta.url));
  const script = `import fs from 'node:fs'; ${interception}; const api = await import(${JSON.stringify(pathToFileURL(entry).href)}); await api.${operation === "apply" ? "applyRepositoryChangePlan" : "recoverRepositoryChangePlan"}({ root: ${JSON.stringify(root)}, plan: ${JSON.stringify(plan)} });`;
  const child = spawn(globalThis.process.execPath, ["--input-type=module"], { stdio: ["pipe", "pipe", "pipe"] });
  child.stdin.end(script);
  let stderr = "";
  child.stderr.on("data", (data) => { stderr += data; });
  const exit = await new Promise((resolve, reject) => { child.on("error", reject); child.on("exit", resolve); });
  expect(stderr).toBe("");
  expect(exit).toBe(71);
}
async function recoverInProcess(root: string, plan: ReturnType<typeof planFor>) {
  const entry = fileURLToPath(new URL("../../../dist/public/workspace.js", import.meta.url));
  const script = `const api = await import(${JSON.stringify(pathToFileURL(entry).href)}); process.stdout.write(JSON.stringify(api.recoverRepositoryChangePlan({ root: ${JSON.stringify(root)}, plan: ${JSON.stringify(plan)} })));`;
  const child = spawn(globalThis.process.execPath, ["--input-type=module"], { stdio: ["pipe", "pipe", "pipe"] });
  child.stdin.end(script);
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (data) => { stdout += data; });
  child.stderr.on("data", (data) => { stderr += data; });
  const exit = await new Promise((resolve, reject) => { child.on("error", reject); child.on("exit", resolve); });
  return { exit, stdout, stderr };
}
afterEach(() => {
  vi.restoreAllMocks();
  roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true }));
});

describe("applying a reviewed repository change plan", () => {


  it("serializes apply and recovery across processes through asynchronous verification", async () => {
    const root = fixture();
    const plan = planFor(root);
    expect(plan.status).toBe("reviewable");
    const marker = path.join(os.tmpdir(), `monoatlas-lock-${process.pid}-${Date.now()}-${Math.random()}.ready`);
    const entry = fileURLToPath(new URL("../../../dist/features/changes/composition/change-execution.js", import.meta.url));
    const script = `import fs from 'node:fs'; const { executeRepositoryChangePlan } = await import(${JSON.stringify(pathToFileURL(entry).href)}); const result = await executeRepositoryChangePlan({ root: ${JSON.stringify(root)}, plan: ${JSON.stringify(plan)}, verify: async () => { fs.writeFileSync(${JSON.stringify(marker)}, 'ready'); await new Promise(resolve => process.stdin.once('data', resolve)); return { ok: true, diagnostics: [], errors: [], unknown: [{ code: 'fixture-unknown', message: 'Unresolved fixture fact' }], summary: {}, providerSummary: {}, execution: {}, coverage: {} }; } }); process.stdout.write(JSON.stringify(result));`;
    // Keep stdin available for the verification signal; plan JSON may exceed argv limits.
    const child = spawn(globalThis.process.execPath, ["--input-type=module", "-e",
      "await import('data:text/javascript;base64,' + (await import('node:fs')).readFileSync(3).toString('base64'))"], { stdio: ["pipe", "pipe", "pipe", "pipe"] });
    (child.stdio[3] as Writable).end(script);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (data) => { stdout += data; });
    child.stderr.on("data", (data) => { stderr += data; });
    const childExit = new Promise((resolve, reject) => {
      child.on("error", reject);
      child.on("exit", resolve);
    });
    let exit;
    try {
      const deadline = Date.now() + 10000;
      while (!fs.existsSync(marker) && Date.now() < deadline && child.exitCode === null) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(fs.existsSync(marker), stderr.slice(0, 300)).toBe(true);
      const duringVerification = snapshot(root);
      expect(recoverRepositoryChangePlan({ root, plan })).toMatchObject({
        ok: false, status: "rejected", issues: [expect.objectContaining({ code: "change-in-progress" })],
      });
      expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({
        ok: false, status: "rejected", issues: [expect.objectContaining({ code: "change-in-progress" })],
      });
      expect(snapshot(root)).toEqual(duringVerification);
    } finally {
      if (child.exitCode === null) child.stdin.end("continue\n");
      exit = await childExit;
      fs.rmSync(marker, { force: true });
    }
    expect(stderr).toBe("");
    expect(exit).toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({ status: "completed", verification: { unknown: [
      { code: "fixture-unknown", message: "Unresolved fixture fact" },
    ] } });
    expect(fs.existsSync(path.join(root, ".monoatlas/.change-execution.lock"))).toBe(false);
    expect(fs.existsSync(path.join(root, plan.scope.path, "index.ts"))).toBe(true);
  });

  it("keeps apply and recovery previews free of lock artifacts", async () => {
    const root = fixture();
    const plan = planFor(root);
    expect(plan.status).toBe("reviewable");
    const before = snapshot(root);
    expect(await applyRepositoryChangePlan({ root, plan, dryRun: true })).toMatchObject({ ok: true, status: "dry-run" });
    expect(recoverRepositoryChangePlan({ root, plan, dryRun: true })).toMatchObject({ ok: true, status: "no-pending-change" });
    expect(snapshot(root)).toEqual(before);
    expect(fs.existsSync(path.join(root, ".monoatlas/.change-execution.lock"))).toBe(false);
  });

  it("preserves later source and configuration edits during recovery", async () => {
    const root = fixture();
    fs.writeFileSync(path.join(root, ".monoatlas/index.js"), 'throw new Error("verification failed");\n');
    const plan = planFor(root);
    expect(plan.status).toBe("reviewable");
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: false, status: "verification-failed" });
    const userFile = path.join(root, plan.scope.path, "index.ts");
    fs.writeFileSync(userFile, "// later user work\n");
    fs.writeFileSync(path.join(root, plan.scope.path, "notes.txt"), "later notes\n");
    const configPath = path.join(root, ".monoatlas/config/applications.yaml");
    fs.appendFileSync(configPath, "\n# later configuration work\n");
    const before = snapshot(root);
    const recoveryPreview = recoverRepositoryChangePlan({ root, plan, dryRun: true });
    expect(recoveryPreview).toMatchObject({ ok: false, status: "recovery-required", issues: expect.arrayContaining([
      expect.objectContaining({ code: "recovery-conflict", path: ".monoatlas/config/applications.yaml" }),
      expect.objectContaining({ code: "recovery-conflict", path: `${plan.scope.path}/index.ts` }),
    ]) });
    expect(snapshot(root)).toEqual(before);
    const recovered = recoverRepositoryChangePlan({ root, plan });
    expect(recovered).toMatchObject({ ok: false, status: "recovery-required", issues: expect.arrayContaining([
      expect.objectContaining({ code: "recovery-conflict", path: ".monoatlas/config/applications.yaml" }),
      expect.objectContaining({ code: "recovery-conflict", path: `${plan.scope.path}/index.ts` }),
    ]) });
    const expectedTree = plan.scope.path.split("/").reduce((entries, name: string) => entries.find(([entry]) => entry === name)![1] as Snapshot, before);
    expect(snapshot(path.join(root, plan.scope.path))).toEqual(expectedTree);
    expect(fs.readFileSync(userFile, "utf8")).toBe("// later user work\n");
    expect(fs.readFileSync(path.join(root, plan.scope.path, "notes.txt"), "utf8")).toBe("later notes\n");
    expect(fs.readFileSync(configPath, "utf8")).toContain("# later configuration work");
  });

  it("recovers a real process interrupted after publishing a file", async () => {
    const root = fixture();
    const plan = planFor(root);
    const file = path.join(root, "plan.json");
    fs.writeFileSync(file, JSON.stringify(plan));
    const entry = fileURLToPath(new URL("../../../dist/index.js", import.meta.url));
    // Terminate after link, before the post-write journal update. The staged inode
    // recorded before publication lets the next process safely recognize ownership.
    const script = `import fs from 'node:fs'; const original = fs.linkSync; fs.linkSync = (from, to) => { original(from, to); if (String(to).endsWith('/billing/index.ts')) process.exit(71); }; const { applyRepositoryChangePlan } = await import(${JSON.stringify(pathToFileURL(entry).href)}); await applyRepositoryChangePlan({ root: ${JSON.stringify(root)}, plan: JSON.parse(fs.readFileSync(${JSON.stringify(file)}, 'utf8')) });`;
    const child = spawn(globalThis.process.execPath, ["--input-type=module"], { stdio: ["pipe", "pipe", "pipe"] });
    child.stdin.end(script);
    let stderr = "";
    child.stderr.on("data", (data) => { stderr += data; });
    const exit = await new Promise((resolve, reject) => { child.on("error", reject); child.on("exit", resolve); });
    expect(stderr).toBe("");
    expect(exit).toBe(71);
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: false, status: "recovery-required" });
    expect(recoverRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "rolled-back" });
    expect(fs.existsSync(path.join(root, plan.scope.path))).toBe(false);
    expect((await applyRepositoryChangePlan({ root, plan })).ok).toBe(true);
  });

  it("serializes competing recovery attempts after the lock owner is killed", async () => {
    const root = fixture();
    const plan = planFor(root);
    await interruptedProcess(root, plan, "apply", `const original = fs.linkSync; fs.linkSync = (from, to) => { original(from, to); if (String(to).endsWith('/billing/index.ts')) process.exit(71); }`);
    const attempts = await Promise.all([recoverInProcess(root, plan), recoverInProcess(root, plan)]);
    for (const attempt of attempts) {
      expect(attempt.exit).toBe(0);
      expect(attempt.stderr).toBe("");
    }
    const statuses = attempts.map((attempt) => (JSON.parse(attempt.stdout) as { status: string }).status);
    expect(statuses).toContain("rolled-back");
    expect(statuses.every((status) => ["rolled-back", "no-pending-change", "rejected"].includes(status))).toBe(true);
    expect(fs.existsSync(path.join(root, plan.scope.path))).toBe(false);
    expect(fs.existsSync(path.join(root, ".monoatlas/changes/active.json"))).toBe(false);
    expect(fs.existsSync(path.join(root, ".monoatlas/.change-execution.lock"))).toBe(false);
  });

  it("protects later configuration choices after applying explicit feature declarations", async () => {
    const root = fixture();
    fs.writeFileSync(path.join(root, ".monoatlas/index.js"), 'throw new Error("verification failed");\n');
    const plan = planFor(root);
    expect(plan.operations.some((step) => step.kind === "update-config")).toBe(true);
    expect((await applyRepositoryChangePlan({ root, plan })).status).toBe("verification-failed");
    editConfig(root, (config) => { config.applications.client.architecture.features.billing.extensions["backend-integration"] = true; });
    const authoredApplications = fs.readFileSync(path.join(root, ".monoatlas/config/applications.yaml"), "utf8");
    expect(recoverRepositoryChangePlan({ root, plan })).toMatchObject({ ok: false, status: "recovery-required", issues: [expect.objectContaining({ code: "recovery-conflict", path: ".monoatlas/config/applications.yaml" })] });
    expect(fs.readFileSync(path.join(root, ".monoatlas/config/applications.yaml"), "utf8")).toBe(authoredApplications);
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: false, issues: [expect.objectContaining({ code: "interrupted-change" })] });
    expect(fs.readFileSync(path.join(root, ".monoatlas/config/applications.yaml"), "utf8")).toBe(authoredApplications);
  });

  it.each(["apply", "apply-failure", "recover"])("recognizes a completed receipt after interruption during finalization via %s", async (operation) => {
    const root = fixture();
    const plan = planFor(root);
    await interruptedProcess(root, plan, "apply", `const original = fs.unlinkSync; fs.unlinkSync = (target) => { if (target.endsWith('/changes/active.json')) process.exit(71); return original(target); }`);
    expect(fs.existsSync(path.join(root, ".monoatlas/changes/active.json"))).toBe(true);
    if (operation === "apply-failure") fs.writeFileSync(path.join(root, ".monoatlas/index.js"), 'throw new Error("new unrelated failure");\n');
    const applyFailure = operation === "apply-failure"
      ? await applyRepositoryChangePlan({ root, plan })
      : null;
    expect(applyFailure === null).toBe(operation !== "apply-failure");
    expect(applyFailure?.ok ?? null).toBe(operation === "apply-failure" ? false : null);
    expect(applyFailure?.status ?? null).toBe(operation === "apply-failure" ? "verification-failed" : null);
    const completion = operation === "apply"
      ? await applyRepositoryChangePlan({ root, plan })
      : recoverRepositoryChangePlan({ root, plan });
    expect(completion).toMatchObject({ ok: true, status: operation === "apply" ? "completed" : "already-completed" });
    expect(fs.existsSync(path.join(root, ".monoatlas/changes/active.json"))).toBe(false);
    expect(fs.existsSync(path.join(root, plan.scope.path, "index.ts"))).toBe(true);
  });



  it("does not claim completion when a repeated check mutates applied output", async () => {
    const root = fixture();
    const plan = planFor(root);
    expect((await applyRepositoryChangePlan({ root, plan })).ok).toBe(true);
    fs.writeFileSync(path.join(root, ".monoatlas/index.js"), `import fs from 'node:fs'; fs.appendFileSync(new URL('../client/src/features/billing/index.ts', import.meta.url), '// later edit during check\\n'); export default { name: 'mutating-extension' };\n`);
    const result = await applyRepositoryChangePlan({ root, plan });
    expect(result).toMatchObject({ ok: false, status: "verification-failed" });
    expect(result.issues).toContainEqual(expect.objectContaining({ code: "applied-state-changed" }));
  });


});
