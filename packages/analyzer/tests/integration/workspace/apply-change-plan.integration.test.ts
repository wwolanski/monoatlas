/*
 * @scenario-id monoatlas-analyzer-workspace-apply-change-plan
 * @targets package:analyzer
 * @scenario previews without writes or extension execution and preserves inherited YAML on apply
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: previews without writes or extension execution and preserves inherited YAML on apply
 */

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";
import { stringify } from "yaml";

import { canonicalJson } from "#src/features/architecture/domain/canonical-json.js";
import type { ExplicitArchitecture } from "#src/features/architecture/index.js";
import { readFixtureYaml } from "#tests/support/changes-documents.js";
import { linkWorkspaceNodeModules } from "#tests/support/link-workspace-node-modules.js";
import { analyzeRepository, applyRepositoryChangePlan, inspectRepositoryPath } from "@monoatlas/analyzer";
import { createSeedDesign, createSeedProject } from "@monoatlas/analyzer/architecture";
import { planRepositoryChange, recoverRepositoryChangePlan, seedWorkspace } from "@monoatlas/analyzer/workspace";

import type { Writable } from "node:stream";

const roots: string[] = [];
const appScope = { kind: "application", applicationId: "client" };
function fixture(options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-apply-"));
  roots.push(root);
  seedWorkspace(root, { featureName: "orders", applications: { client: { kind: "react-client", root: "client" } }, ...options });
  linkWorkspaceNodeModules(root);
  return root;
}
type ClientConfig = {
  applications: { client: { architecture: { features: Record<string, { extensions: Record<string, boolean> }> }; rules: Record<string, object> } };
  tooling: { alias: string };
};
function editConfig(root: string, edit: (config: ClientConfig) => void) {
  const target = path.join(root, ".monoatlas/config.yaml");
  const config = readFixtureYaml<ClientConfig>(fs.readFileSync(target, "utf8"));
  edit(config);
  fs.writeFileSync(target, stringify(config));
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
  it("updates an included configuration fragment while preserving the include and rejecting fragment drift", async () => {
    const root = fixture();
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const config = readFixtureYaml<Partial<ClientConfig>>(fs.readFileSync(configPath, "utf8"));
    const applications = config.applications;
    const tooling = config.tooling;
    delete config.applications;
    delete config.tooling;
    fs.mkdirSync(path.join(root, ".monoatlas/config"));
    fs.writeFileSync(path.join(root, ".monoatlas/config/applications.yaml"), stringify(applications));
    fs.writeFileSync(path.join(root, ".monoatlas/config/tooling.yaml"), stringify(tooling));
    fs.writeFileSync(configPath, `${stringify(config)}applications: !include config/applications.yaml\ntooling: !include config/tooling.yaml\n`);

    const plan = planFor(root);
    expect(plan.operations.find(({ kind }) => kind === "update-config")?.configurationFiles)
      .toEqual([expect.objectContaining({ path: ".monoatlas/config/applications.yaml", sourceFingerprint: expect.any(String) })]);
    const fragmentPath = path.join(root, ".monoatlas/config/applications.yaml");
    fs.appendFileSync(path.join(root, ".monoatlas/config/tooling.yaml"), "\n# preserved fragment note\n");
    const stale = await applyRepositoryChangePlan({ root, plan, dryRun: true });
    expect(stale).toMatchObject({ ok: false });
    expect(stale.issues.some(({ code }) => code === "files-changed" || code === "plan-outdated")).toBe(true);
    expect(readFixtureYaml<ClientConfig["applications"]>(fs.readFileSync(fragmentPath, "utf8")).client.architecture.features).not.toHaveProperty("billing");

    const currentPlan = planFor(root);
    const result = await applyRepositoryChangePlan({ root, plan: currentPlan });
    expect(result).toMatchObject({ ok: true, status: "completed" });
    expect(fs.readFileSync(configPath, "utf8")).toContain("applications: !include config/applications.yaml");
    expect(fs.readFileSync(configPath, "utf8")).toContain("tooling: !include config/tooling.yaml");
    expect(readFixtureYaml<ClientConfig["applications"]>(fs.readFileSync(fragmentPath, "utf8")).client.architecture.features).toHaveProperty("billing");
    expect(fs.readFileSync(path.join(root, ".monoatlas/config/tooling.yaml"), "utf8")).toContain("# preserved fragment note");
  }, 30000);

  it("previews without writes or extension execution and preserves inherited YAML on apply", async () => {
    const root = fixture();
    const config = fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8");
    const plan = planFor(root);
    const baseline = await analyzeRepository({ root, command: "check" });
    expect(baseline.errors).toEqual([]);
    fs.writeFileSync(path.join(root, ".monoatlas/index.js"), 'throw new Error("dry-run must not execute extensions");\n');
    const before = snapshot(root);
    expect(await applyRepositoryChangePlan({ root, plan, dryRun: true })).toMatchObject({ ok: true, status: "dry-run", verification: { status: "not-run" } });
    expect(snapshot(root)).toEqual(before);
    fs.unlinkSync(path.join(root, ".monoatlas/index.js"));
    fs.writeFileSync(path.join(root, "unrelated-dirty.txt"), "unfinished user work\n");
    const result = await applyRepositoryChangePlan({ root, plan });
    expect(result).toMatchObject({ ok: true, status: "completed", verification: { status: "passed", errors: [] } });
    type Warning = { ruleId: string; severity: string; location: { file: string }; evidence: { issueType: string }; message: string };
    const warningTuple = ({ ruleId, severity, location, evidence, message }: Warning) =>
      [ruleId, severity, location.file, evidence.issueType, message];
    const deadFileWarnings = (diagnostics: unknown) => (diagnostics as Warning[]).filter((entry) => entry.ruleId === "DEAD-001");
    const expectedWarnings = deadFileWarnings(baseline.diagnostics).map(warningTuple);
    const commentOnly = (contents: string) => contents.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "").trim() === "";
    const generatedDeadFilePaths = plan.operations.filter((operation) => operation.kind === "create-file" &&
      operation.path.startsWith(`${plan.scope.path}/`) && commentOnly(operation.contents!)).map(({ path: file }) => file);
    for (const file of generatedDeadFilePaths) expectedWarnings.push([
      "DEAD-001", "warning", file, "files",
      `Knip reported files: ${file}. Verify actual runtime and framework entrypoints. Remove the file if it has no intended consumer; retain it only with a real use or an accurately configured runtime entrypoint.`,
    ]);
    expect(deadFileWarnings(result.verification.diagnostics).map(warningTuple).sort((a, b) => a[2].localeCompare(b[2])))
      .toEqual(expectedWarnings.sort((a, b) => a[2].localeCompare(b[2])));
    expect((result.verification.diagnostics as Warning[]).filter((entry) => entry.ruleId !== "DEAD-001")).toEqual([]);
    const appliedConfig = readFixtureYaml<ClientConfig>(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8"));
    const expectedConfig = readFixtureYaml<ClientConfig>(config);
    expectedConfig.applications.client.architecture.features.billing = (plan.targetContract.applications.client.architecture as ExplicitArchitecture).features.billing;
    expect(appliedConfig).toEqual(expectedConfig);
    expect(appliedConfig.applications.client.architecture.features).toHaveProperty("billing");
    expect(fs.readFileSync(path.join(root, "unrelated-dirty.txt"), "utf8")).toBe("unfinished user work\n");
    expect(inspectRepositoryPath({ root, target: "client/src/features/billing/index.ts" })).toMatchObject({ status: "declared", path: "client/src/features/billing/index.ts" });
    expect(fs.existsSync(path.join(root, ".monoatlas/changes/active.json"))).toBe(false);
  }, 30000);

  it("creates the exact projected feature with local overrides and custom paths without editing app, manifests or sibling", async () => {
    const options = { applications: { client: { kind: "react-client" as const, root: "web/source" } }, architecture: { version: 2, layers: { infrastructure: "adapters" } } };
    const root = fixture(options);
    const target = path.join(root, ".monoatlas/config.yaml");
    fs.appendFileSync(target, "\n# Preserve this repository note\n");
    const before = snapshot(root);
    const change = { extensions: { "backend-integration": true, "client-state": true }, presets: { "backend-integration": { preset: "advanced", version: 1 } } };
    const plan = planFor(root, change);
    const projection = createSeedProject(createSeedDesign({ applications: options.applications,
      architecture: (plan.targetContract.applications.client.architecture as ExplicitArchitecture), featureNames: ["billing"] }));
    const entries = projection.entries.filter((entry) => (entry.path === plan.scope.path || entry.path.startsWith(`${plan.scope.path}/`)) && entry.templateId !== "seed.runtime.react-vite");
    expect(plan.operations.filter((op) => op.kind.startsWith("create-")).map((op) => op.path).sort()).toEqual([
      ...entries.map((entry) => entry.path), `${plan.scope.path}/index.ts`,
      "web/source/src/shared/http", "web/source/src/shared/http/client.ts",
    ].sort());
    expect(plan.operations).toContainEqual(expect.objectContaining({ kind: "create-file", path: "web/source/src/shared/http/client.ts",
      reason: expect.objectContaining({ code: "activated-repository-requirement" }) }));
    expect(plan.operations.find((op) => op.path === `${plan.scope.path}/index.ts`)?.contents).toContain("Export named symbols needed by consumers");
    expect(plan.tasks.map(({ code }) => code)).toContain("state-lifecycle");
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "requires-work", verification: { status: "not-run" } });
    expect(fs.readFileSync(path.join(root, "web/source/src/shared/http/client.ts"), "utf8")).toContain("Configure technical HTTP transport");
    const materializedEntries = entries.map((entry) => {
      const absolute = path.join(root, entry.path);
      return entry.kind === "file"
        ? { path: entry.path, kind: entry.kind, content: fs.readFileSync(absolute, "utf8") }
        : { path: entry.path, kind: entry.kind, isDirectory: fs.statSync(absolute).isDirectory() };
    });
    expect(materializedEntries).toEqual(entries.map((entry) => entry.kind === "file"
      ? { path: entry.path, kind: entry.kind, content: entry.content }
      : { path: entry.path, kind: entry.kind, isDirectory: true }));
    expect(readFixtureYaml<ClientConfig>(fs.readFileSync(target, "utf8"))).toEqual(plan.targetContract);
    expect(fs.readFileSync(target, "utf8")).toContain("# Preserve this repository note");
    for (const name of ["package.json", "web/source/src/app", "web/source/src/shared/lib", "web/source/src/features/orders"]) {
      const get = (tree: Snapshot | string, parts: string[]): Snapshot | string => parts.length ? get((tree as Snapshot).find(([key]) => key === parts[0])![1], parts.slice(1)) : tree;
      expect(get(snapshot(root), name.split("/"))).toEqual(get(before, name.split("/")));
    }
  }, 30000);

  it("respects nested configured public entrypoints", async () => {
    const root = fixture();
    editConfig(root, (config) => { config.applications.client.rules["BOUNDARY-007"] = { enabled: true, severity: null, options: { entrypoints: ["public/feature.ts"] }, exceptions: [] }; });
    fs.mkdirSync(path.join(root, "client/src/features/orders/public"));
    fs.renameSync(path.join(root, "client/src/features/orders/index.ts"), path.join(root, "client/src/features/orders/public/feature.ts"));
    const main = path.join(root, "client/src/app/main.ts");
    fs.writeFileSync(main, fs.readFileSync(main, "utf8").replace("@/features/orders/index.js", "@/features/orders/public/feature.js"));
    const result = await applyRepositoryChangePlan({ root, plan: planFor(root) });
    expect(result).toMatchObject({ ok: true, status: "completed" });
    expect(fs.existsSync(path.join(root, "client/src/features/billing/public/feature.ts"))).toBe(true);
    expect(fs.existsSync(path.join(root, "client/src/features/billing/index.ts"))).toBe(false);
  }, 30000);

  it.each(["modified", "version", "configuration", "collision", "symlink", "outside-root"])("rejects %s before writes", async (kind) => {
    const root = fixture();
    const plan = planFor(root);
    if (kind === "modified") plan.operations[0].path = "client/src/shared/forged";
    if (kind === "version") plan.apiVersion = "monoatlas.change-plan/v0";
    if (kind === "configuration") editConfig(root, (config) => { config.tooling.alias = "@new"; });
    if (kind === "collision") {
      fs.mkdirSync(path.join(root, plan.scope.path));
      fs.writeFileSync(path.join(root, plan.scope.path, "user.txt"), "keep\n");
    }
    if (kind === "symlink") fs.symlinkSync(path.join(root, "client/src/features/orders"), path.join(root, plan.scope.path), "dir");
    const before = kind === "symlink" ? null : snapshot(root);
    const result = await applyRepositoryChangePlan({ root: kind === "outside-root" ? fixture() : root, plan });
    expect(result.ok).toBe(false);
    expect(result.status).toBe("rejected");
    expect(result.verification.status).toBe("not-run");
    const after = before === null ? null : snapshot(root);
    expect(after).toEqual(before);
    expect(fs.existsSync(path.join(root, ".monoatlas/changes"))).toBe(false);
  }, 30000);

  it("rejects an API migration after source fingerprints drift, before writing", async () => {
    const root = fixture({ architecture: { extensions: { "backend-integration": true } } });
    const source = path.join(root, "client/src/features/orders/infrastructure/api/orders.ts");
    fs.mkdirSync(path.dirname(source), { recursive: true });
    fs.writeFileSync(source, "export const loadOrders = () => [];\n");
    const plan = planRepositoryChange({ root, change: {
      kind: "organize-api", scope: appScope, feature: "orders", decisions: { "api-operations": "read-write" },
      moves: [{ from: "client/src/features/orders/infrastructure/api/orders.ts", to: "client/src/features/orders/infrastructure/api/read/orders.ts" }],
    } });
    fs.appendFileSync(source, "// user changed the reviewed source after planning\n");
    const beforeApply = snapshot(root);

    const result = await applyRepositoryChangePlan({ root, plan });

    expect(result).toMatchObject({
      ok: false,
      status: "rejected",
      verification: { status: "not-run" },
      issues: [expect.objectContaining({ code: "files-changed" })],
    });
    expect(snapshot(root)).toEqual(beforeApply);
    expect(fs.existsSync(path.join(root, "client/src/features/orders/infrastructure/api/read/orders.ts"))).toBe(false);
    expect(fs.existsSync(path.join(root, ".monoatlas/changes/active.json"))).toBe(false);
  }, 30000);

  it("refuses a freshly recomputed identifier for forged operations", async () => {
    const root = fixture();
    const plan = planFor(root);
    plan.operations.find((op) => op.kind === "create-file")!.contents += "// forged\n";
    const fingerprint = (value: string) => `sha256:${createHash("sha256").update(value).digest("hex")}`;
    const op = plan.operations.find((item) => item.kind === "create-file")!;
    op.contentFingerprint = fingerprint(op.contents!);
    const body: Partial<typeof plan> = { ...plan };
    delete body.id;
    plan.id = fingerprint(canonicalJson(body));
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: false, status: "rejected" });
    expect(fs.existsSync(path.join(root, plan.scope.path))).toBe(false);
  }, 30000);

  it("refuses API migration and separate policy changes", async () => {
    const root = fixture({ architecture: { extensions: { "backend-integration": true } } });
    const policies = planFor(root, { policy: { rules: { "BOUNDARY-007": false } } });
    expect(await applyRepositoryChangePlan({ root, plan: policies })).toMatchObject({ ok: false, issues: [expect.objectContaining({ code: "policy-review-required" })] });
    const api = planRepositoryChange({ root, change: { kind: "organize-api", scope: appScope, feature: "orders", decisions: { "api-operations": "read-write" } } });
    expect(api.status).toBe("manual");
    expect(api.tasks.map(({ code }) => code)).toContain("classify-api-file");
    expect(await applyRepositoryChangePlan({ root, plan: api })).toMatchObject({ ok: false, issues: [expect.objectContaining({ code: "plan-not-automatic" })] });
  }, 30000);

  it("repeats successfully without recreating files and refuses changed applied output", async () => {
    const root = fixture();
    const plan = planFor(root);
    expect((await applyRepositoryChangePlan({ root, plan })).ok).toBe(true);
    const before = snapshot(root);
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "completed", alreadyApplied: true });
    expect(snapshot(root)).toEqual(before);
    fs.appendFileSync(path.join(root, plan.scope.path, "index.ts"), "// user's next edit\n");
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: false, issues: [expect.objectContaining({ code: "applied-state-changed" })] });
    expect(recoverRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "already-completed" });
    expect(fs.readFileSync(path.join(root, plan.scope.path, "index.ts"), "utf8")).toContain("user's next edit");
  }, 30000);

  it("rolls back its writes on a write error and leaves user files intact", async () => {
    const root = fixture();
    const plan = planFor(root, { extensions: { "backend-integration": true } });
    const original = fs.linkSync;
    const spy = vi.spyOn(fs, "linkSync").mockImplementation((from, to) => {
      if (String(to).endsWith("gateway.ts")) throw new Error("injected write failure");
      return original(from, to);
    });
    const result = await applyRepositoryChangePlan({ root, plan });
    spy.mockRestore();
    expect(result).toMatchObject({ ok: false, status: "rolled-back" });
    expect(fs.existsSync(path.join(root, plan.scope.path))).toBe(false);
    expect(fs.existsSync(path.join(root, ".monoatlas/changes/active.json"))).toBe(false);
    expect(fs.readdirSync(path.join(root, ".monoatlas/changes"))).toEqual([]);
    expect((await applyRepositoryChangePlan({ root, plan })).ok).toBe(true);
  }, 30000);

  it("reports verification failure and can explicitly recover unchanged outputs including YAML", async () => {
    const root = fixture();
    const baseline = fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8");
    fs.writeFileSync(path.join(root, ".monoatlas/index.js"), 'throw new Error("verification extension failed");\n');
    const plan = planFor(root, { extensions: { "backend-integration": true } });
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: false, status: "verification-failed", verification: { status: "failed" } });
    const before = snapshot(root);
    expect(recoverRepositoryChangePlan({ root, plan, dryRun: true })).toMatchObject({ ok: true, status: "dry-run" });
    expect(snapshot(root)).toEqual(before);
    expect(recoverRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "rolled-back" });
    expect(fs.existsSync(path.join(root, plan.scope.path))).toBe(false);
    expect(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8")).toBe(baseline);
    expect(recoverRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "no-pending-change" });
  }, 30000);

  it("retries verification after failure and blocks other plans while it is incomplete", async () => {
    const root = fixture();
    fs.writeFileSync(path.join(root, ".monoatlas/index.js"), 'throw new Error("verification failed");\n');
    const plan = planFor(root);
    expect((await applyRepositoryChangePlan({ root, plan })).status).toBe("verification-failed");
    const other = planFor(root, { feature: "returns" });
    expect(await applyRepositoryChangePlan({ root, plan: other })).toMatchObject({ ok: false, issues: [expect.objectContaining({ code: "change-in-progress" })] });
    fs.unlinkSync(path.join(root, ".monoatlas/index.js"));
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "completed", alreadyApplied: true });
  }, 30000);

  it("serializes apply and recovery across processes through asynchronous verification", async () => {
    const root = fixture();
    const plan = planFor(root);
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
  }, 30000);

  it("keeps apply and recovery previews free of lock artifacts", async () => {
    const root = fixture();
    const plan = planFor(root);
    const before = snapshot(root);
    expect(await applyRepositoryChangePlan({ root, plan, dryRun: true })).toMatchObject({ ok: true, status: "dry-run" });
    expect(recoverRepositoryChangePlan({ root, plan, dryRun: true })).toMatchObject({ ok: true, status: "no-pending-change" });
    expect(snapshot(root)).toEqual(before);
    expect(fs.existsSync(path.join(root, ".monoatlas/.change-execution.lock"))).toBe(false);
  });

  it("preserves later source and configuration edits during recovery", async () => {
    const root = fixture();
    fs.writeFileSync(path.join(root, ".monoatlas/index.js"), 'throw new Error("verification failed");\n');
    const plan = planFor(root, { extensions: { "backend-integration": true } });
    await applyRepositoryChangePlan({ root, plan });
    const userFile = path.join(root, plan.scope.path, "index.ts");
    fs.writeFileSync(userFile, "// later user work\n");
    fs.writeFileSync(path.join(root, plan.scope.path, "notes.txt"), "later notes\n");
    editConfig(root, (config) => { config.tooling.alias = "@later"; });
    const before = snapshot(root);
    expect(recoverRepositoryChangePlan({ root, plan, dryRun: true })).toMatchObject({ ok: false, status: "recovery-required" });
    expect(snapshot(root)).toEqual(before);
    const recovered = recoverRepositoryChangePlan({ root, plan });
    expect(recovered).toMatchObject({ ok: false, status: "recovery-required" });
    expect(recovered.issues.map((entry) => entry.path)).toContain(".monoatlas/config.yaml");
    const expectedTree = plan.scope.path.split("/").reduce((entries, name: string) => entries.find(([entry]) => entry === name)![1] as Snapshot, before);
    expect(snapshot(path.join(root, plan.scope.path))).toEqual(expectedTree);
    expect(fs.readFileSync(userFile, "utf8")).toBe("// later user work\n");
    expect(fs.readFileSync(path.join(root, plan.scope.path, "notes.txt"), "utf8")).toBe("later notes\n");
    expect(readFixtureYaml<ClientConfig>(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8")).tooling.alias).toBe("@later");
  }, 30000);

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
  }, 30000);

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
  }, 30000);

  it("protects later configuration choices after applying explicit feature declarations", async () => {
    const root = fixture();
    fs.writeFileSync(path.join(root, ".monoatlas/index.js"), 'throw new Error("verification failed");\n');
    const plan = planFor(root);
    expect(plan.operations.some((step) => step.kind === "update-config")).toBe(true);
    expect((await applyRepositoryChangePlan({ root, plan })).status).toBe("verification-failed");
    editConfig(root, (config) => { config.applications.client.architecture.features.billing.extensions["backend-integration"] = true; });
    const authoredConfig = fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8");
    expect(recoverRepositoryChangePlan({ root, plan })).toMatchObject({ ok: false, status: "recovery-required", issues: [expect.objectContaining({ code: "recovery-conflict", path: ".monoatlas/config.yaml" })] });
    expect(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8")).toBe(authoredConfig);
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: false, issues: [expect.objectContaining({ code: "interrupted-change" })] });
    expect(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8")).toBe(authoredConfig);
  }, 30000);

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
  }, 30000);

  it("continues recovery after interruption immediately after restoring YAML", async () => {
    const root = fixture();
    const configFile = path.join(root, ".monoatlas/config.yaml");
    const baseline = fs.readFileSync(configFile, "utf8");
    fs.chmodSync(configFile, 0o640);
    fs.writeFileSync(path.join(root, ".monoatlas/index.js"), 'throw new Error("verification failed");\n');
    const plan = planFor(root, { extensions: { "backend-integration": true } });
    expect((await applyRepositoryChangePlan({ root, plan })).status).toBe("verification-failed");
    expect(fs.statSync(configFile).mode & 0o777).toBe(0o640);
    await interruptedProcess(root, plan, "recover", `const original = fs.renameSync; fs.renameSync = (from, to) => { original(from, to); if (from.endsWith('.restore') && to.endsWith('/config.yaml')) process.exit(71); }`);
    expect(fs.readFileSync(configFile, "utf8")).toBe(baseline);
    expect(recoverRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "rolled-back" });
    expect(fs.statSync(configFile).mode & 0o777).toBe(0o640);
    expect(fs.existsSync(path.join(root, plan.scope.path))).toBe(false);
  }, 30000);

  it("does not claim completion when a repeated check mutates applied output", async () => {
    const root = fixture();
    const plan = planFor(root);
    expect((await applyRepositoryChangePlan({ root, plan })).ok).toBe(true);
    fs.writeFileSync(path.join(root, ".monoatlas/index.js"), `import fs from 'node:fs'; fs.appendFileSync(new URL('../client/src/features/billing/index.ts', import.meta.url), '// later edit during check\\n'); export default { name: 'mutating-extension' };\n`);
    const result = await applyRepositoryChangePlan({ root, plan });
    expect(result).toMatchObject({ ok: false, status: "verification-failed" });
    expect(result.issues).toContainEqual(expect.objectContaining({ code: "applied-state-changed" }));
  }, 30000);

  it("preflights recovery stages and refuses tampered journals and symlinked journal directories", async () => {
    const root = fixture();
    const plan = planFor(root);
    await interruptedProcess(root, plan, "apply", `const original = fs.linkSync; fs.linkSync = (from, to) => { original(from, to); if (String(to).endsWith('/billing/index.ts')) process.exit(71); }`);
    const journalFile = path.join(root, ".monoatlas/changes/active.json");
    const source = fs.readFileSync(journalFile, "utf8");
    const journal = JSON.parse(source) as { steps: { kind: string; state: string; stage?: string }[] };
    const stage = journal.steps.find((step) => step.kind === "create-file" && step.state === "intent")?.stage;
    if (!stage) throw new Error("Missing staged file for pending create operation.");
    fs.appendFileSync(path.join(root, stage), "// later stage edit\n");
    expect(recoverRepositoryChangePlan({ root, plan, dryRun: true })).toMatchObject({ ok: false, status: "recovery-required" });
    const before = snapshot(path.join(root, plan.scope.path));
    expect(recoverRepositoryChangePlan({ root, plan }).ok).toBe(false);
    expect(snapshot(path.join(root, plan.scope.path))).toEqual(before);
    fs.writeFileSync(journalFile, source.replace('"writing"', '"completed"'));
    expect(recoverRepositoryChangePlan({ root, plan })).toMatchObject({ ok: false, issues: [expect.objectContaining({ code: "recovery-failed" })] });
    const other = fixture();
    const next = planFor(other);
    fs.symlinkSync(path.join(root, ".monoatlas/changes"), path.join(other, ".monoatlas/changes"), "dir");
    expect(await applyRepositoryChangePlan({ root: other, plan: next })).toMatchObject({ ok: false, status: "rejected" });
    expect(fs.existsSync(path.join(other, next.scope.path))).toBe(false);
  }, 30000);
});
