/*
 * @scenario-id testing-system-migration-plan
 * @targets package:analyzer
 * @scenario An explicitly classified test can be safely relocated under its declared test owner.
 * @flow The planner resolves physical ownership and target placement, then the journal applies the reviewed move.
 * @expect Dry-run preserves inputs, apply moves only the classified file, and stale plans are rejected.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { afterEach, describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";

import { executeRepositoryChangePlan } from "#src/features/changes/composition/change-execution.js";
import { makeSteps } from "#src/features/changes/infrastructure/workspace/change-execution.js";
import { applyRepositoryChangePlan } from "@monoatlas/analyzer";
import { authorRepositoryConfiguration } from "@monoatlas/analyzer/architecture";
import { planRepositoryChange, recoverRepositoryChangePlan, validateRepositoryChangePlan } from "@monoatlas/analyzer/workspace";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";

const roots: string[] = [];
function write(root: string, relative: string, contents: string) {
  const target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
}
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-testing-system-plan-"));
  roots.push(root);
  write(root, ".monoatlas/config.yaml", stringify(repositoryModelConfig({ apps: [], servers: [], packages: [], unmanaged: [] })));
  write(root, "scripts/release.test.js", "test('release keeps the package contract', () => {});\n");
  return root;
}
const declaration = {
  apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1",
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

async function interruptAfterWrite(root: string, plan: object, method: string, relative: string) {
  const entry = fileURLToPath(new URL("../../../dist/index.js", import.meta.url));
  const script = `import fs from 'node:fs';
const method = ${JSON.stringify(method)};
const original = fs[method];
fs[method] = (from, to) => { const result = original(from, to); if (to.endsWith(${JSON.stringify(path.join(path.sep, relative))})) process.exit(71); return result; };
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
  it.each([false, true])("keeps authored v2 architecture intact during migration and guide refresh (split=%s)", async (split) => {
    const root = fixture();
    const filename = ".monoatlas/config.yaml";
    const packagesFile = ".monoatlas/config/packages.yaml";
    const testsFile = ".monoatlas/config/testing.yaml";
    const guide = ".monoatlas/AGENTS.md";
    const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");
    const { packages, ...contract } = authorRepositoryConfiguration(repositoryModelConfig({ apps: [], servers: [], unmanaged: [] }));
    const legacy = stringify(packages).replaceAll("source-lint: true", "type-locality: false # preserve owner choice");
    expect(legacy).toContain("type-locality: false");
    const testingSystem = { ...declaration, owners: [...declaration.owners, ...Object.keys(packages).map((id) => ({
      owner: `package:${id}`, sourceRoots: ["src"], testRoot: "tests", management: "unmanaged", reason: "No suites declared.",
    }))] };
    const header = stringify({ ...contract, architectureVersion: 2 });
    if (split) {
      write(root, filename, header + "packages: !include config/packages.yaml\ntestingSystem: !include config/testing.yaml\n");
      write(root, packagesFile, legacy);
      write(root, testsFile, stringify(testingSystem));
    } else {
      write(root, filename, header + "packages:\n" + legacy.replace(/^./gm, "  $&") + stringify({ testingSystem }));
    }
    const before = read(filename);
    const planner = await import("#src/features/changes/composition/change-planning.js");
    const request = { root, change: { kind: "migrate-testing-system", migrationChoice: "recommended" } } as const;
    const plan = planner.planRepositoryChange(request);
    expect(new Set(plan.monorepoChange?.configurationPaths.map(([key]) => key))).toEqual(new Set(["testingSystem"]));
    expect(plan.operations[0].configurationFiles?.map(({ path }) => path)).toEqual(split ? [testsFile] : undefined);
    const verify = () => Promise.resolve({ ok: true, diagnostics: [], errors: [] });
    expect(await executeRepositoryChangePlan({ root, plan, verify })).toMatchObject({ ok: true });
    const preserved = () => split ? [read(filename), read(packagesFile)] : [read(filename).split("testingSystem:")[0]];
    const expected = split ? [before, legacy] : [before.split("testingSystem:")[0]];
    expect(preserved()).toEqual(expected);
    const migrated = read(split ? testsFile : filename);
    expect(migrated).toContain("monoatlas.testing-system/v3");
    write(root, guide, "# User guide\n");
    const refresh = planner.planRepositoryChange(request);
    expect(refresh.monorepoChange?.configurationPaths).toEqual([]);
    expect(refresh.operations.map(({ path }) => path)).toEqual([guide]);
    expect(await executeRepositoryChangePlan({ root, plan: refresh, verify })).toMatchObject({ ok: true });
    expect(read(guide)).toContain("monoatlas:generated-testing-guide:start");
    expect(read(split ? testsFile : filename)).toBe(migrated);
    expect(preserved()).toEqual(expected);
    expect(planner.planRepositoryChange(request).operations).toEqual([]);
  });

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

  it("previews the managed Vitest scope before applying an explicit v2 profile and can opt out", async () => {
    const root = fixture();
    const filename = ".monoatlas/config.yaml";
    const original = { ...declaration, suites: [{ ...declaration.suites[0], runner: "vitest", runnerVersion: "5.1.2" }] };
    const source = fs.readFileSync(path.join(root, filename), "utf8") + stringify({ testingSystem: original });
    write(root, filename, source);
    const policy = { scope: "all-managed-vitest", nestedAnalysis: { matlasCheckMaxWorkers: 1 },
      execution: { pool: "forks", isolate: true, fileParallelism: true, sequenceConcurrent: false } };
    const target = { ...original, apiVersion: "monoatlas.testing-system/v2", vitestPolicy: policy };
    const plan = planRepositoryChange({ root, change: { ...change, testingSystem: target, classifications: [] } });
    expect(plan.tasks.map(({ code }) => code)).toContain("review-vitest-policy");
    expect(plan.targetContract.testingSystem).toEqual(target);
    expect(plan.monorepoChange).toMatchObject({ vitestPolicy: {
      before: null, after: policy, previouslyCoveredSuites: [], coveredSuites: ["repository-unit"],
    } });
    expect(fs.readFileSync(path.join(root, filename), "utf8")).toBe(source);
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true });
    const rollback = planRepositoryChange({ root, change: { ...change,
      testingSystem: { ...target, vitestPolicy: null }, classifications: [] } });
    expect(rollback.tasks.map(({ code }) => code)).toContain("review-vitest-policy");
    expect(await applyRepositoryChangePlan({ root, plan: rollback })).toMatchObject({ ok: true });
    expect(parse(fs.readFileSync(path.join(root, filename), "utf8"))).toMatchObject({
      testingSystem: { ...original, apiVersion: "monoatlas.testing-system/v2", vitestPolicy: null },
    });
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

  it("preserves surrounding YAML bytes during a testing policy update and recovery", async () => {
    const root = fixture();
    const filename = ".monoatlas/config.yaml";
    const absolute = path.join(root, filename);
    const flowIgnores = Array.from({ length: 12 }, (_, index) => "fixtures/reviewed-path-" + index + "/**").join(", ");
    const configuration = fs.readFileSync(absolute, "utf8").replace(/^ {2}ignores:\n(?: {4}- [^\n]*\n)+/m,
      "  ignores: [" + flowIgnores + "] # keep this flow sequence\n");
    expect(configuration).toContain("keep this flow sequence");
    const prefix = ("# reviewed policy\n" + configuration + "# testing suite policy\n").replaceAll("\n", "\r\n");
    const suffix = "# separate public metadata\r\nexternalPackages: {} # keep this comment\r\n";
    const oldDeclaration = stringify({ testingSystem: declaration }).replaceAll("\n", "\r\n");
    const before = prefix + oldDeclaration + suffix;
    write(root, filename, before);
    const updated = structuredClone(declaration);
    updated.suites[0].timeoutMs += 1000;
    const plan = planRepositoryChange({ root, change: { ...change, testingSystem: updated, classifications: [] } });
    const unreviewed = structuredClone(plan);
    Object.assign(unreviewed.targetContract.testingSystem!.owners[0], { testRoot: "other-tests" });
    expect(() => makeSteps(root, unreviewed)).toThrow(/outside the selected plan scope/);
    const dryRun = await applyRepositoryChangePlan({ root, plan, dryRun: true });
    expect(dryRun).toMatchObject({ ok: true, status: "dry-run" });
    expect(fs.readFileSync(absolute, "utf8")).toBe(before);
    await interruptAfterWrite(root, plan, "renameSync", filename);
    const after = fs.readFileSync(absolute, "utf8");
    expect(after.startsWith(prefix)).toBe(true);
    expect(after.endsWith(suffix)).toBe(true);
    expect(after.replaceAll("\r\n", "")).not.toContain("\n");
    expect(parse(after)).toEqual(plan.targetContract);
    expect(recoverRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "rolled-back" });
    expect(fs.readFileSync(absolute, "utf8")).toBe(before);
    const recomputed = planRepositoryChange({ root, change: { ...change, testingSystem: updated, classifications: [] } });
    const applied = await applyRepositoryChangePlan({ root, plan: recomputed });
    expect(applied).toMatchObject({ ok: true, operations: dryRun.operations });
    expect(fs.readFileSync(absolute, "utf8")).toBe(after);
  });

  it("updates an existing testing policy inside a flow-style repository document", async () => {
    const root = fixture();
    const filename = ".monoatlas/config.yaml";
    const absolute = path.join(root, filename);
    const config: unknown = parse(fs.readFileSync(absolute, "utf8"));
    const prefix = '{ "testingSystem": ';
    const suffix = ",\n" + JSON.stringify(config, null, 2).slice(2) + "\n";
    const before = prefix + JSON.stringify(declaration) + suffix;
    write(root, filename, before);
    const updated = structuredClone(declaration);
    updated.suites[0].timeoutMs += 1000;
    const plan = planRepositoryChange({ root, change: { ...change, testingSystem: updated, classifications: [] } });
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true });
    expect(fs.readFileSync(absolute, "utf8")).toBe(prefix + JSON.stringify(updated) + suffix);
  });

  it("rejects case collisions and rolls back an interrupted move from the journal", async () => {
    const root = fixture();
    write(root, "tests/scripts/Release.unit.test.js", "preserve existing case variant\n");
    const collision = planRepositoryChange({ root, change });
    expect(collision.blockers.some(({ code }) => code === "case-collision")).toBe(true);
    fs.rmSync(path.join(root, "tests/scripts/Release.unit.test.js"));

    const plan = planRepositoryChange({ root, change });
    const original = fs.readFileSync(path.join(root, "scripts/release.test.js"), "utf8");
    await interruptAfterWrite(root, plan, "linkSync", "tests/scripts/release.unit.test.js");
    expect(recoverRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "rolled-back" });
    expect(fs.readFileSync(path.join(root, "scripts/release.test.js"), "utf8")).toBe(original);
    expect(fs.existsSync(path.join(root, "tests/scripts/release.unit.test.js"))).toBe(false);
  }, 30000);
});
