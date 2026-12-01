/*
 * @scenario-id repoatlas-cli-plan
 * @targets package:cli
 * @scenario renders monorepo scope, tasks and verification commands without feature-only fields
 * @flow Invoke the RepoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: renders monorepo scope, tasks and verification commands without feature-only fields
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createServerSeedDesign } from "@repoatlas/analyzer/architecture";
import { seedWorkspace } from "@repoatlas/analyzer/workspace";
import { afterEach, describe, expect, it } from "vitest";

import { runRepoAtlas } from "#cli/run-cli.js";

const roots = [];
const cli = fileURLToPath(new URL("../../bin/repoatlas.js", import.meta.url));
function fixture(change = { kind: "add-feature", feature: "billing" }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-plan-cli-"));
  roots.push(root);
  seedWorkspace(root, { featureName: "orders", applications: { client: { kind: "react-client", root: "client" } } });
  const scopedChange = change.scope
    ? change
    : { ...change, scope: { kind: "application", applicationId: "client" } };
  fs.writeFileSync(path.join(root, "request.json"), JSON.stringify(scopedChange));
  fs.writeFileSync(path.join(root, ".repoatlas/index.js"), 'throw new Error("Planning must not execute extensions");\n');
  return root;
}
async function run(root, argv) {
  const output = [];
  const result = await runRepoAtlas({ root, argv, write: (line) => output.push(line) });
  return { result, output: output.join("\n") };
}
function tree(root) {
  return fs.readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).map((entry) =>
    [entry.name, entry.isSymbolicLink() ? `symlink:${fs.readlinkSync(path.join(root, entry.name))}` : entry.isDirectory() ? tree(path.join(root, entry.name)) : fs.readFileSync(path.join(root, entry.name), "utf8")]);
}
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { force: true, recursive: true })));

describe("CLI change plans", () => {
  it("renders monorepo scope, tasks and verification commands without feature-only fields", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-monorepo-plan-text-"));
    roots.push(root);
    seedWorkspace(root, { design: createServerSeedDesign({ applicationId: "api", root: "services/api", units: ["orders"], starters: false }) });
    fs.writeFileSync(path.join(root, "request.json"), JSON.stringify({
      kind: "add-module", application: "api", unit: "billing", starters: false,
    }));
    const before = tree(root);
    const { result, output } = await run(root, ["plan", "request.json", "--format", "text"]);
    expect(result.ok, output).toBe(true);
    expect(output).toContain("application: api");
    expect(output).toContain("Manual task: wire-server-module");
    expect(output).toContain("Verify explicitly:");
    expect(output).not.toContain("undefined");
    expect(tree(root)).toEqual(before);
  });

  it("returns one deterministic JSON document without writes or extension execution", async () => {
    const root = fixture();
    const before = tree(root);
    const { result, output } = await run(root, ["plan", "request.json", "--full"]);
    expect(result.ok).toBe(true);
    const plan = JSON.parse(output);
    expect(plan.apiVersion).toBe("repoatlas.change-plan/v3");
    expect(plan.executable).toBe(false);
    const expected = plan.operations.filter((operation) => operation.path.startsWith("client/src/features/billing/"));
    expect(expected.length).toBeGreaterThan(0);
    expect(plan.operations.map((operation) => operation.path)).toContain(".repoatlas/config.yaml");
    const configuration = plan.operations.find((operation) => operation.path === ".repoatlas/config.yaml");
    expect(configuration).toMatchObject({ path: ".repoatlas/config.yaml", automatic: true });
    for (const file of expected.filter((entry) => entry.kind === "file")) {
      expect(plan.operations.find((operation) => operation.path === file.path)).toMatchObject({ contents: file.content, templateId: file.templateId, templateVersion: file.templateVersion });
    }
    expect(tree(root)).toEqual(before);
    const process = spawnSync(globalThis.process.execPath, [cli, "plan", "request.json", "--format=json", "--full"], { cwd: root, encoding: "utf8", timeout: 30000, maxBuffer: 32 * 1024 * 1024 });
    expect(process.status).toBe(0);
    expect(process.stderr).toBe("");
    expect(JSON.parse(process.stdout)).toEqual(plan);
    expect(tree(root)).toEqual(before);
  });

  it("shows manual work, policy changes, impact and preconditions in text", async () => {
    const root = fixture({ kind: "add-feature", feature: "billing", policy: { rules: { "BOUNDARY-004": false } } });
    const { output } = await run(root, ["plan", "request.json", "--format", "text", "--full"]);
    for (const label of ["Execution: unavailable; this is a review document.", "Operation:", "Policy change: rules.BOUNDARY-004", "rule-disabled", "Manual task: policy-change", "Fingerprint configuration:", "Precondition:", "Limitation:"]) expect(output).toContain(label);
  });

  it("uses the same requirement comparison in options and supported plans, including text details", async () => {
    const root = fixture({ kind: "configure-state", feature: "orders", extensions: { "ui-state": true },
      decisions: { "ui-state-selectors": "directory" } });
    const preview = await run(root, ["options", "client/src/features/orders", "--decision=ui-state-selectors", "--value=directory"]);
    const planned = await run(root, ["plan", "request.json", "--full"]);
    expect(planned.result.ok).toBe(true);
    expect(preview.result.ok).toBe(true);
    const comparison = JSON.parse(planned.output).comparison;
    expect(comparison).toMatchObject({ apiVersion: "repoatlas.architecture-contract-comparison/v1", execution: { status: "not-run" } });
    expect(comparison.requirements).toEqual(preview.result.preview.requirements);
    expect(comparison.validations).toEqual(preview.result.preview.validations);
    expect(comparison.requirements.enable.map(({ ruleId }) => ruleId)).toEqual(expect.arrayContaining(["PURITY-001", "PURITY-002", "BOUNDARY-031"]));
    const text = await run(root, ["plan", "request.json", "--format=text", "--full"]);
    for (const label of ["Enables requirements:", "PURITY-001:", "owner: orders", "Changes configuration:", "Application details:", "Origins:"])
      expect(text.output).toContain(label);
  });

  it("shows unresolved specifiers and their limited resolution scope in text plans", async () => {
    const root = fixture({ kind: "configure-library", feature: "orders", decisions: { "server-cache-library": "tanstack-query" } });
    fs.writeFileSync(path.join(root, "client/src/features/orders/unresolved-imports.ts"), [
      'import "zustand/vanilla";',
      'import "@custom/feature";',
      'import "./missing.js";',
    ].join("\n"));

    const { result, output } = await run(root, ["plan", "request.json", "--format", "text", "--full"]);

    expect(result.ok).toBe(true);
    expect(output).toContain('Limitation: unresolved-dependency client/src/features/orders/unresolved-imports.ts [specifier: "@custom/feature"]');
    expect(output).toContain("may name an installed package or a project-specific alias");
    expect(output).toContain('Limitation: unresolved-dependency client/src/features/orders/unresolved-imports.ts [specifier: "./missing.js"]');
    expect(output).toContain("No unique static repository target was resolved");
  });

  it("renders state task locations and observed files below their manual task", async () => {
    const root = fixture({ kind: "configure-state", feature: "orders", extensions: { "ui-state": true } });
    fs.writeFileSync(path.join(root, "client/src/features/orders/ui/components/consumer.tsx"),
      'import { useUiState } from "@/features/orders/ui/hooks/ui-state/use-ui-state.js";\nexport const Consumer = useUiState;\n');

    const { result, output } = await run(root, ["plan", "request.json", "--format", "text", "--full"]);

    expect(result.ok).toBe(true);
    expect(output).toContain("after ui-state runtime: client/src/features/orders/ui/providers/ui-state");
    expect(output).toContain("after ui-state binding: client/src/features/orders/ui/hooks/ui-state");
    expect(output).toContain("Manual task: state-consumers client/src/features/orders");
  });

  it("plans application global state through an explicit application scope", async () => {
    const root = fixture({ kind: "configure-state", scope: { kind: "application", applicationId: "client" },
      extensions: { "global-state": true }, decisions: { "global-state-engine": "react" } });
    const { result, output } = await run(root, ["plan", "request.json", "--format", "text", "--save", "global.plan.json"]);
    const plan = JSON.parse(fs.readFileSync(path.join(root, "global.plan.json"), "utf8"));
    expect(result.ok).toBe(true);
    expect(plan.scope).toMatchObject({ kind: "application", path: "client/src/app" });
    expect(output).toContain("application: client (client/src/app)");
    expect(plan.operations.some((operation) => operation.path === "client/src/app/state/store")).toBe(true);
    expect((await run(root, ["validate-plan", "global.plan.json"])).result.ok).toBe(true);
    expect((await run(root, ["apply", "global.plan.json"])).result.ok).toBe(true);
    expect(fs.existsSync(path.join(root, "client/src/app/state/store"))).toBe(true);
  });

  it("rejects repository scope for feature decisions or a mixed feature request", async () => {
    const root = fixture({ kind: "configure-state", scope: { kind: "repository" }, feature: "orders",
      decisions: { "ui-state-engine": "react" } });
    const { result, output } = await run(root, ["plan", "request.json"]);
    expect(result.ok).toBe(false);
    expect(output).toContain("Application architecture changes require scope");
  });

  it("explains that requires-work library plans can apply mechanical operations", async () => {
    const root = fixture({ kind: "configure-library", feature: "orders", decisions: { "server-cache-library": "tanstack-query" } });
    const { result, output } = await run(root, ["plan", "request.json", "--format", "text"]);
    expect(result.ok).toBe(true);
    expect(output).toContain("RepoAtlas change plan — requires-work");
    expect(output).toContain("Execution: mechanical operations can be applied");
    expect(output).toContain("semantic tasks remain and verification will not run");
    expect(output).toContain("Manual task:");
  });

  it("resolves input/output paths from the invocation directory and uses the repository root", async () => {
    const root = fixture();
    const nested = path.join(root, ".repoatlas");
    fs.copyFileSync(path.join(root, "request.json"), path.join(nested, "request.json"));
    const { result, output } = await run(nested, ["plan", "request.json", "--save=plan.json", "--full"]);
    expect(result.ok).toBe(true);
    expect(JSON.parse(output).root).toBe(root);
    expect(result.saved.path).toBe(".repoatlas/plan.json");
    const validation = await run(nested, ["validate-plan", "plan.json"]);
    expect(JSON.parse(validation.output)).toMatchObject({ apiVersion: "repoatlas.plan-validation/v1", valid: true });
    const original = fs.readFileSync(path.join(nested, "plan.json"));
    expect((await run(nested, ["plan", "request.json", "--save", "plan.json"])).result.ok).toBe(false);
    expect(fs.readFileSync(path.join(nested, "plan.json"))).toEqual(original);
  }, 30000);

  it("returns a failing process status for stale or modified plans", async () => {
    const root = fixture();
    await run(root, ["plan", "request.json", "--save", "plan.json"]);
    fs.mkdirSync(path.join(root, "client/src/features/billing"));
    const process = spawnSync(globalThis.process.execPath, [cli, "validate-plan", "plan.json"], { cwd: root, encoding: "utf8" });
    expect(process.status).toBe(1);
    expect(JSON.parse(process.stdout)).toMatchObject({ valid: false, issues: expect.arrayContaining([expect.objectContaining({ code: "files-changed" })]) });
    expect(process.stderr).toBe("");
  });

  it("rejects unsupported requests and returns blockers for existing feature targets", async () => {
    const root = fixture({ kind: "unknown-operation", feature: "orders" });
    const unknown = JSON.parse((await run(root, ["plan", "request.json"])).output);
    expect(unknown.errors).toContainEqual(expect.objectContaining({ code: "PLAN_INPUT_ERROR" }));
    fs.writeFileSync(path.join(root, "request.json"), JSON.stringify({ kind: "add-feature", scope: { kind: "application", applicationId: "client" }, feature: "orders" }));
    const blocked = await run(root, ["plan", "request.json", "--full"]);
    expect(blocked.result.ok).toBe(false);
    expect(JSON.parse(blocked.output).status).toBe("blocked");
  });

  it.each(["missing-config", "invalid-json", "invalid-request", "symlink-config"])("reports %s as JSON without writes", async (scenario) => {
    const root = fixture();
    if (scenario === "missing-config") fs.rmSync(path.join(root, ".repoatlas/config.yaml"));
    if (scenario === "invalid-json") fs.writeFileSync(path.join(root, "request.json"), "{");
    if (scenario === "invalid-request") fs.writeFileSync(path.join(root, "request.json"), JSON.stringify({ kind: "add-feature", feature: "../outside" }));
    if (scenario === "symlink-config") {
      fs.renameSync(path.join(root, ".repoatlas/config.yaml"), path.join(root, "config-backup.yaml"));
      fs.symlinkSync("../config-backup.yaml", path.join(root, ".repoatlas/config.yaml"));
    }
    const before = tree(root);
    const { result, output } = await run(root, ["plan", "request.json"]);
    expect(result.ok).toBe(false);
    expect(JSON.parse(output).errors[0]).toMatchObject({ stage: "planning" });
    expect(tree(root)).toEqual(before);
  });
});
