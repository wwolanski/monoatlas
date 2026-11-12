/*
 * @scenario-id testing-system-migration-plan
 * @targets package:analyzer
 * @scenario An explicitly classified test can be safely relocated under its declared test owner.
 * @flow The planner resolves physical ownership and target placement, then the journal applies the reviewed move.
 * @expect Dry-run preserves inputs, apply moves only the classified file, and stale plans are rejected.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { stringify } from "yaml";

import { applyRepositoryChangePlan } from "@repoatlas/analyzer";
import { planRepositoryChange, recoverRepositoryChangePlan, validateRepositoryChangePlan } from "@repoatlas/analyzer/workspace";
import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";

const roots = [];
function write(root, relative, contents) {
  const target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
}
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-testing-system-plan-"));
  roots.push(root);
  write(root, ".repoatlas/config.yaml", stringify(repositoryModelConfig({ apps: [], servers: [], packages: [], unmanaged: [] })));
  write(root, "scripts/release.test.js", "test('release keeps the package contract', () => {});\n");
  return root;
}
const declaration = {
  apiVersion: "repoatlas.testing-system/v1", convention: "owner-mirror/v1",
  owners: [{ owner: "repository", sourceRoots: ["scripts"], testRoot: "tests", management: "managed", reason: null }],
  suites: [{ id: "repository-unit", owner: "repository", kind: "unit", runner: "node-test", runnerVersion: "24.22.1",
    bridgeVersion: null, cwd: ".", config: null, command: null, retryPolicy: { retries: 0 },
    requiredCapabilities: ["inventory", "discovery", "results"], files: { include: ["tests/scripts/**/*.unit.test.js"], exclude: [] },
    timeoutMs: 30000, environment: "node", participants: [],
    variants: [{ id: "node", required: true, project: null, platform: "any", shards: ["all"] }], prerequisites: [],
    coverage: { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] } }],
  gates: [], requirements: [], quarantine: [], deviations: [],
};
const change = { kind: "configure-testing-system", testingSystem: declaration,
  classifications: [{ id: "release-unit", path: "scripts/release.test.js", level: "unit", targets: [{ owner: "repository" }], responsibility: "scripts" }] };

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

async function interruptAfterMoveDestination(root, plan) {
  const entry = fileURLToPath(new URL("../../../src/public/index.js", import.meta.url));
  const script = `import fs from 'node:fs';
const original = fs.linkSync;
fs.linkSync = (from, to) => { const result = original(from, to); if (to.endsWith('/tests/scripts/release.unit.test.js')) process.exit(71); return result; };
const api = await import(${JSON.stringify(pathToFileURL(entry).href)});
await api.applyRepositoryChangePlan({ root: ${JSON.stringify(root)}, plan: ${JSON.stringify(plan)} });`;
  const child = spawn(process.execPath, ["--input-type=module"], { stdio: ["pipe", "pipe", "pipe"] });
  child.stdin.end(script);
  let stderr = "";
  child.stderr.on("data", (data) => { stderr += data; });
  const exit = await new Promise((resolve, reject) => { child.on("error", reject); child.on("exit", resolve); });
  expect(stderr).toBe("");
  expect(exit).toBe(71);
}

describe("testing system migration plan", () => {
  it("moves an explicitly classified candidate, updates the declaration, and supports dry-run/apply/recovery", async () => {
    const root = fixture();
    const plan = planRepositoryChange({ root, change });
    expect(plan.blockers).toEqual([]);
    expect(plan.operations).toContainEqual(expect.objectContaining({ kind: "move-file", path: "scripts/release.test.js", to: "tests/scripts/release.unit.test.js" }));
    expect(plan.targetContract.testingSystem).toEqual(declaration);
    expect(plan.tasks.map(({ code }) => code)).toContain("review-testing-discovery");
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(true);
    expect(await applyRepositoryChangePlan({ root, plan, dryRun: true })).toMatchObject({ ok: true });
    expect(fs.existsSync(path.join(root, "scripts/release.test.js"))).toBe(true);
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, verification: { status: "not-run" } });
    expect(fs.existsSync(path.join(root, "scripts/release.test.js"))).toBe(false);
    expect(fs.existsSync(path.join(root, "tests/scripts/release.unit.test.js"))).toBe(true);
    expect(recoverRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true });
  });

  it("requires explicit classifications and refuses stale source fingerprints", async () => {
    const root = fixture();
    const unclassified = planRepositoryChange({ root, change: { ...change, classifications: [] } });
    expect(unclassified.operations.some(({ kind }) => kind === "move-file")).toBe(false);
    expect(unclassified.tasks.some(({ code, path: taskPath }) => code === "classify-test-candidate" && taskPath === "scripts/release.test.js")).toBe(true);

    const plan = planRepositoryChange({ root, change });
    write(root, "scripts/release.test.js", "changed after review\n");
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(false);
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: false });
    expect(fs.existsSync(path.join(root, "scripts/release.test.js"))).toBe(true);
  });

  it("rejects case collisions and rolls back an interrupted move from the journal", async () => {
    const root = fixture();
    write(root, "tests/scripts/Release.unit.test.js", "preserve existing case variant\n");
    const collision = planRepositoryChange({ root, change });
    expect(collision.blockers.some(({ code }) => code === "case-collision")).toBe(true);
    fs.rmSync(path.join(root, "tests/scripts/Release.unit.test.js"));

    const plan = planRepositoryChange({ root, change });
    const original = fs.readFileSync(path.join(root, "scripts/release.test.js"), "utf8");
    await interruptAfterMoveDestination(root, plan);
    expect(recoverRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "rolled-back" });
    expect(fs.readFileSync(path.join(root, "scripts/release.test.js"), "utf8")).toBe(original);
    expect(fs.existsSync(path.join(root, "tests/scripts/release.unit.test.js"))).toBe(false);
  }, 30000);
});
