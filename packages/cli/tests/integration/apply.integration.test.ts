/*
 * @scenario-id monoatlas-cli-apply
 * @targets package:cli
 * @scenario previews through the public CLI without mutating the repository
 * @flow Invoke the MonoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: previews through the public CLI without mutating the repository
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { planRepositoryChange } from "@monoatlas/analyzer/workspace";
import { seedWorkspace } from "@monoatlas/analyzer/workspace";
import { afterEach, describe, expect, it } from "vitest";

import { isRecord } from "#cli/presentation/json-view.js";

import { prepareReactPlatformFixture } from "../support/react-platform-fixture.js";

const roots: string[] = [];
const cli = fileURLToPath(new URL("../../bin/matlas.js", import.meta.url));
interface FeatureChange {
  kind: string;
  feature: string;
  scope?: { kind: "application"; applicationId: string } | { kind: "repository" };
  decisions?: Record<string, string>;
}

function fixture(change: FeatureChange = { kind: "add-feature", feature: "billing" }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-apply-cli-"));
  roots.push(root);
  seedWorkspace(root, { featureName: "orders", applications: { client: { kind: "react-client", root: "client" } } });
  prepareReactPlatformFixture(root, "client/src");
  const scopedChange = change.scope
    ? change
    : { ...change, scope: { kind: "application", applicationId: "client" } };
  const plan = planRepositoryChange({ root, change: scopedChange });
  fs.writeFileSync(path.join(root, "plan.json"), JSON.stringify(plan));
  return { root, plan };
}
function run(root: string, ...args: string[]) {
  const result = spawnSync(globalThis.process.execPath, [cli, ...args], { cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  if (result.error) throw result.error;
  return result;
}
type Tree = [string, string | Tree][];

function tree(root: string): Tree {
  return fs.readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).map((entry) =>
    [entry.name, entry.isSymbolicLink() ? `symlink:${fs.readlinkSync(path.join(root, entry.name))}` : entry.isDirectory() ? tree(path.join(root, entry.name)) : fs.readFileSync(path.join(root, entry.name), "utf8")]);
}
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { force: true, recursive: true })));

describe("CLI plan application", () => {
  it("previews through the public CLI without mutating the repository", () => {
    const { root } = fixture();
    const before = tree(root);
    const process = run(root, "apply", "plan.json", "--dry-run");
    expect(process.status).toBe(0);
    expect(process.stderr).toBe("");
    expect(JSON.parse(process.stdout)).toMatchObject({ apiVersion: "monoatlas.plan-application/v1", ok: true, dryRun: true });
    expect(tree(root)).toEqual(before);
  });

  // apply verification and the explicit check each run a full provider pipeline.
  it("applies via the public CLI and supports inspect and check afterwards", () => {
    const { root } = fixture();
    const applied = run(root, "apply", "plan.json", "--full");
    expect(applied.status, applied.stderr || applied.stdout.slice(-3000)).toBe(0);
    expect(JSON.parse(applied.stdout)).toMatchObject({ apiVersion: "monoatlas.plan-application/v1", ok: true, dryRun: false });
    expect(fs.existsSync(path.join(root, "client/src/features/billing/index.ts"))).toBe(true);
    const inspected = run(root, "inspect", "client/src/features/billing", "--format", "json", "--full");
    expect(inspected.status).toBe(0);
    expect(JSON.parse(inspected.stdout)).toMatchObject({ path: "client/src/features/billing" });
    const checked = run(root, "check", "--format", "json", "--full");
    expect(checked.status, checked.stderr || checked.stdout.slice(0, 1000)).toBe(0);
    expect(JSON.parse(checked.stdout)).toMatchObject({ apiVersion: "monoatlas.analysis/v2", command: "check" });
  }, 60000);

  it("reports requires-work tasks in text and JSON after applying library operations", () => {
    const { root } = fixture({ kind: "configure-library", feature: "orders", decisions: { "server-cache-library": "tanstack-query" } });
    const applied = run(root, "apply", "plan.json", "--format", "text");
    expect(applied.status).toBe(0);
    expect(applied.stderr).toBe("");
    expect(applied.stdout).toContain("MonoAtlas application: requires-work");
    expect(applied.stdout).toContain("Verification: not-run");
    expect(applied.stdout).toContain("Verification reason: The plan still has semantic integration tasks.");
    expect(applied.stdout).toContain("Manual task:");

    const repeated = run(root, "apply", "plan.json", "--format", "json");
    expect(repeated.status).toBe(0);
    const result: unknown = JSON.parse(repeated.stdout);
    expect(result).toMatchObject({ ok: true, status: "requires-work", verification: { status: "not-run", reason: expect.any(String) } });
    if (!isRecord(result) || !isRecord(result.verification) || !Array.isArray(result.verification.tasks)) {
      throw new Error("Missing verification tasks");
    }
    expect(result.verification.tasks.length).toBeGreaterThan(0);
  });

  it("rejects a changed plan and a stale plan with coded JSON errors", () => {
    const { root, plan } = fixture();
    fs.writeFileSync(path.join(root, "plan.json"), JSON.stringify({ ...plan, description: "changed" }));
    const changed = run(root, "apply", "plan.json");
    expect(changed.status).toBe(1);
    expect(JSON.parse(changed.stdout)).toMatchObject({ issues: expect.arrayContaining([expect.objectContaining({ code: "plan-modified" })]) });

    const next = fixture();
    fs.mkdirSync(path.join(next.root, "client/src/features/billing"));
    const stale = run(next.root, "apply", "plan.json");
    expect(stale.status).toBe(1);
    const rejected: unknown = JSON.parse(stale.stdout);
    if (!isRecord(rejected) || !Array.isArray(rejected.issues)) throw new Error("Missing stale plan issues");
    expect(rejected.issues.length).toBeGreaterThan(0);
  });

  it("recovers through the subprocess and reports no pending transaction", () => {
    const { root } = fixture();
    const recovery = run(root, "recover-plan", "plan.json", "--dry-run");
    expect(recovery.status).toBe(0);
    expect(JSON.parse(recovery.stdout)).toMatchObject({ apiVersion: "monoatlas.plan-recovery/v1", ok: true, status: "no-pending-change", dryRun: true });
  });

  it("returns a failing process status when verification fails", () => {
    const { root } = fixture();
    fs.writeFileSync(path.join(root, ".monoatlas/index.js"), 'throw new Error("verification fixture failure");\n');
    const applied = run(root, "apply", "plan.json", "--format", "text");
    expect(applied.status).toBe(1);
    expect(applied.stdout).toContain("Verification: failed");
    expect(applied.stdout).toContain("verification fixture failure");
  }, 30000);

  it("rejects invalid flags and exposes both commands in help", () => {
    const { root } = fixture();
    const invalid = run(root, "apply", "plan.json", "--unknown");
    expect(invalid.status).toBe(1);
    expect(invalid.stderr).toContain("Unknown matlas apply option");
    const help = run(root, "help", "change");
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("matlas help change apply");
    expect(help.stdout).toContain("matlas help change recover-plan");
  });
});
