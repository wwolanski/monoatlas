/*
 * @scenario-id vitest-effective-execution-profile
 * @targets package:analyzer#responsibility:src/features/testing/infrastructure/adapters/out/runner
 * @scenario Active v2 Vitest runs report resolved execution settings and module timing.
 * @flow Resolve the managed suite → execute its Vitest project → validate the profile sidecar against the run result.
 * @expect The receipt ties complete effective project settings and relative module timing to the run identity.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { test } from "vitest";

import type { VitestPolicy } from "#src/features/architecture/index.js";
import type { RunnerSuite } from "#src/features/testing/application/ports/out/types/test-runner-port.js";
import { discoverTestSuite, runTestSuite } from "#src/features/testing/infrastructure/adapters/out/runner/runner-adapter.js";
import { testingSuite } from "#tests/support/testing-system.js";

const repository = process.cwd();
const policy: VitestPolicy = {
  scope: "all-managed-vitest",
  execution: { pool: "forks", isolate: true, fileParallelism: true, sequenceConcurrent: false },
  nestedAnalysis: { matlasCheckMaxWorkers: 1 },
};

async function profileFixture(cleanup: (fn: () => Promise<void>) => void) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "monoatlas-vitest-profile-"));
  cleanup(() => fs.rm(directory, { recursive: true, force: true }));
  const root = path.join(directory, "consumer");
  const modules = path.join(repository, "node_modules");
  // The runner manifest and binary must be inside the consumer's fingerprint boundary.
  await fs.symlink(modules, path.join(directory, "node_modules"), "junction");
  await fs.cp(path.join(modules, "vitest"), path.join(root, "node_modules/vitest"), { recursive: true });
  const testFile = path.join(root, "sample.unit.test.js");
  const configFile = path.join(root, "vitest.config.mjs");
  const relativeTest = path.relative(root, testFile).split(path.sep).join("/");
  const relativeConfig = path.relative(root, configFile).split(path.sep).join("/");
  await fs.writeFile(testFile, 'import { test, expect } from "vitest"; test("profile fixture passes", () => expect(2 + 2).toBe(4));\n');
  await fs.writeFile(configFile, `import { defineConfig } from "vitest/config"; export default defineConfig({ root: ${JSON.stringify(root)}, test: { include: [${JSON.stringify(relativeTest)}], maxWorkers: 1, maxConcurrency: 5, coverage: { enabled: false } } });\n`);

  const suite = {
    ...testingSuite({
      id: "vitest-execution-profile",
      runner: "vitest",
      runnerVersion: "5.1.2",
      config: relativeConfig,
      cwd: ".",
      files: { include: [relativeTest], exclude: [] },
      requiredCapabilities: ["discovery", "results"],
      timeoutMs: 30_000,
    }),
    expectedFiles: [relativeTest],
  } satisfies RunnerSuite;
  const variant = { id: "default", project: null, shard: "default" };

  return { root, suite, variant, configFile, relativeTest };
}

test("active v2 Vitest execution records effective settings, identity, and relative module timing", async ({ onTestFinished }) => {
  const { root, suite, variant, relativeTest } = await profileFixture(onTestFinished);
  const inactive = await runTestSuite({ root, suite, variant });
  assert.equal(inactive.executionProfile, undefined);
  assert.equal(inactive.errors.some(({ code }) => code === "TEST_VITEST_PROFILE_PROTOCOL"), false);

  const expectedFingerprint = "a".repeat(64);
  const active = await runTestSuite({ root, suite, variant, vitestPolicy: policy, expectedFingerprint });
  assert.equal(active.executionProfile?.inputFingerprint, expectedFingerprint);
  assert.notEqual(active.observedFingerprint?.value, expectedFingerprint);
  assert.equal(active.inputsUnchanged, true);
  assert.equal(active.execution.result, "passed", JSON.stringify(active.errors));
  assert.equal(active.executionProfile?.identity.runId, active.runId);
  assert.equal(active.executionProfile?.identity.suiteId, suite.id);
  assert.equal(active.executionProfile?.identity.variantId, variant.id);
  assert.equal(active.executionProfile?.identity.shard, variant.shard);
  assert.equal(active.executionProfile?.identity.projectId, null);
  assert.equal(active.executionProfile?.runnerVersion, "5.1.2");
  const analyzerPackage = JSON.parse(await fs.readFile(path.join(repository, "packages/analyzer/package.json"), "utf8")) as { version: string };
  assert.equal(active.executionProfile?.adapterVersion, analyzerPackage.version);
  assert.equal(active.executionProfile?.complete, true);
  assert.equal(active.executionProfiles?.length, 1);
  assert.deepEqual(active.executionProfile?.settings, {
    pool: "forks", isolate: true, fileParallelism: true, sequenceConcurrent: false, maxWorkers: 1, maxConcurrency: 5,
  });
  assert.equal(active.executionProfile?.coverageMode, "none");
  assert.deepEqual(active.executionProfile?.modules?.map(({ moduleId }) => moduleId), [relativeTest]);
  assert.ok((active.executionProfile?.modules?.[0].endedAtMs ?? 0) >= (active.executionProfile?.modules?.[0].startedAtMs ?? Infinity));
  assert.equal(path.isAbsolute(active.executionProfile?.modules?.[0].moduleId ?? ""), false);
});

test("v3 module proof records the runtime environment selected by a module directive", async ({ onTestFinished }) => {
  const { root, suite: baseSuite, variant, relativeTest } = await profileFixture(onTestFinished);
  await fs.writeFile(path.join(root, relativeTest), `/** @vitest-environment jsdom */
import { test, expect } from "vitest";
const directiveInText = "@vitest-environment node";
test("uses the module environment", () => expect(typeof window).toBe("object"));
`);
  const suite: RunnerSuite = { ...baseSuite, executionPolicy: {
    environmentProof: "module", maxWorkers: 1, maxConcurrency: 1, budget: null,
  } };
  const result = await runTestSuite({ root, suite, variant });
  assert.equal(result.execution.result, "passed", JSON.stringify(result.errors));
  assert.equal(result.executionBudget?.applied.maxWorkers, 1);
  assert.equal(result.executionBudget?.applied.maxConcurrency, 1);
  assert.equal(result.executionBudget?.decision.maxWorkers, 1);
  assert.equal(result.executionBudget?.decision.maxConcurrency, 1);
  assert.equal(result.executionBudget?.budget, null);
  const profile = result.executionProfiles?.[0];
  assert.equal(profile?.schemaVersion, 2);
  if (profile?.schemaVersion !== 2) throw new Error("Expected a v2 Vitest profile.");
  assert.deepEqual(profile.environment.modules, [{ moduleId: relativeTest, environment: "jsdom" }]);
  assert.equal(profile.environment.observation, "complete");
  assert.equal(result.execution.discoveredTests, 1);
  assert.equal(result.execution.executedTests, 1);
});

test("v3 module proof keeps separate runtime environments for ephemeral Vitest projects", async ({ onTestFinished }) => {
  const { root, suite: baseSuite, variant, configFile, relativeTest } = await profileFixture(onTestFinished);
  await fs.writeFile(path.join(root, relativeTest), `import { test, expect } from "vitest";
test("runs under the selected project environment", () => expect(["undefined", "object"]).toContain(typeof window));
`);
  await fs.writeFile(configFile, `export default { test: { projects: [
    { test: { name: "node-project", include: [${JSON.stringify(relativeTest)}], environment: "node" } },
    { test: { name: "dom-project", include: [${JSON.stringify(relativeTest)}], environment: "jsdom" } },
  ] } };
`);
  const suite: RunnerSuite = { ...baseSuite, executionPolicy: {
    environmentProof: "module", maxWorkers: 1, maxConcurrency: 1, budget: null,
  } };
  const result = await runTestSuite({ root, suite, variant });
  assert.equal(result.execution.result, "passed", JSON.stringify(result.errors));
  const profiles = new Map(result.executionProfiles?.map((item) => [item.identity.projectId, item]));
  assert.equal(profiles.get("node-project")?.schemaVersion, 2);
  assert.equal(profiles.get("dom-project")?.schemaVersion, 2);
  for (const [projectId, environment] of [["node-project", "node"], ["dom-project", "jsdom"]] as const) {
    const profile = profiles.get(projectId);
    if (profile?.schemaVersion !== 2) throw new Error(`Missing v2 profile for ${projectId}.`);
    assert.deepEqual(profile.environment.modules, [{ moduleId: relativeTest, environment }]);
    assert.equal(profile.environment.observation, "complete");
  }
});

test("keeps effective settings separate for inherited and standalone projects", async ({ onTestFinished }) => {
  const { root, suite, variant, configFile, relativeTest } = await profileFixture(onTestFinished);
  await fs.writeFile(configFile, `export default { test: {
    maxWorkers: 1, pool: "forks", isolate: true, fileParallelism: true,
    projects: [
      { extends: true, test: { name: "inherited", include: [${JSON.stringify(relativeTest)}] } },
      { test: { name: "standalone", include: [${JSON.stringify(relativeTest)}], pool: "threads",
        isolate: false, fileParallelism: false, sequence: { concurrent: true } } }
    ]
  } };\n`);
  const result = await runTestSuite({ root, suite, variant, vitestPolicy: policy });
  assert.equal(result.execution.result, "passed", JSON.stringify(result.errors));
  const profiles = new Map(result.executionProfiles?.map((record) => [record.identity.projectId, record.settings]));
  assert.equal(profiles.size, 2);
  assert.equal(profiles.get("inherited")?.pool, "forks");
  assert.equal(profiles.get("inherited")?.isolate, true);
  assert.equal(profiles.get("standalone")?.pool, "threads");
  assert.equal(profiles.get("standalone")?.isolate, false);
  assert.equal(profiles.get("standalone")?.fileParallelism, false);
  assert.equal(profiles.get("standalone")?.sequenceConcurrent, true);
});

test("reports the CLI override of file parallelism independently of the worker limit", async ({ onTestFinished }) => {
  const { root, suite, variant, configFile } = await profileFixture(onTestFinished);
  const report = path.join(root, "profile.json");
  const reporter = path.join(repository, "packages/analyzer/dist/features/testing/infrastructure/runner/vitest-attempt-reporter.js");
  await promisify(execFile)(process.execPath, [
    path.join(root, "node_modules/vitest/vitest.mjs"), "run", "--config", configFile,
    "--no-file-parallelism", "--reporter", reporter,
  ], {
    cwd: root,
    env: {
      ...process.env,
      MONOATLAS_VITEST_ATTEMPT_REPORT: path.join(root, "attempts.jsonl"),
      MONOATLAS_VITEST_PROFILE_REPORT: report,
      MONOATLAS_VITEST_PROFILE_CONTEXT: JSON.stringify({
        root, runId: "cli", suiteId: suite.id, variantId: variant.id, shard: variant.shard,
        inputFingerprint: null, runnerVersion: suite.runnerVersion, adapterVersion: null,
      }),
    },
  });
  const result = JSON.parse(await fs.readFile(report, "utf8")) as {
    records: { settings: { fileParallelism: boolean; maxWorkers: number } }[];
  };
  assert.equal(result.records[0].settings.fileParallelism, false);
  assert.equal(result.records[0].settings.maxWorkers, 1);
});

test("collects dynamically registered cases with Vitest and runs the selected file once", async ({ onTestFinished }) => {
  const { root, suite, variant, relativeTest } = await profileFixture(onTestFinished);
  await fs.writeFile(path.join(root, relativeTest), `import { test, expect } from "vitest";
    import { writeFileSync } from "node:fs";
    const register = test;
    register("generated case", () => {
      writeFileSync("executed", "yes", { flag: "wx" });
      expect(1).toBe(1);
    });
  `);
  const discovered = await discoverTestSuite({ root, suite, variant, vitestPolicy: policy });
  assert.equal(discovered.discovery.cases?.length, 1, JSON.stringify(discovered.errors));
  assert.deepEqual(discovered.discovery.selectedFiles, [relativeTest]);
  const result = await runTestSuite({ root, suite, variant, vitestPolicy: policy });
  assert.equal(result.execution.result, "passed", JSON.stringify(result.errors));
  assert.equal(result.discovery.cases?.length, 1);
  assert.equal(await fs.readFile(path.join(root, "executed"), "utf8"), "yes");
});
