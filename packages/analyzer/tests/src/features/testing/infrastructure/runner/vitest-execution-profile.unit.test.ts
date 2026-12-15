import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { test } from "vitest";

import type { VitestExecutionProfileEvidence } from "#src/features/testing/domain/test-evidence.types.js";
import VitestAttemptReporter from "#src/features/testing/infrastructure/runner/vitest-attempt-reporter.js";
import { validateVitestExecutionProfileSidecar } from "#src/features/testing/infrastructure/runner/vitest-execution-profile.js";

const profile: VitestExecutionProfileEvidence = {
  schemaVersion: 1,
  identity: { runId: "run-1", suiteId: "suite-1", variantId: "linux", shard: "default", projectId: "unit" },
  inputFingerprint: "sha256:inputs",
  runnerVersion: "5.1.2",
  adapterVersion: "1.0.0",
  settings: { pool: "forks", isolate: true, fileParallelism: true, sequenceConcurrent: false, maxWorkers: "75%", maxConcurrency: 5 },
  coverageMode: "v8",
  complete: true,
  modules: [{ moduleId: "example.unit.test.ts", startedAtMs: 100, endedAtMs: 140 }],
};

const expectation = {
  identity: profile.identity,
  inputFingerprint: profile.inputFingerprint,
  runnerVersion: profile.runnerVersion,
  adapterVersion: profile.adapterVersion,
  root: "/workspace",
  selectedProjectId: "unit",
  testFiles: ["example.unit.test.ts"],
  reportedProjects: ["unit"],
};

test("validates the profile sidecar against invocation identity and Vitest JSON results", () => {
  assert.deepEqual(validateVitestExecutionProfileSidecar({ schemaVersion: 1, records: [profile] }, expectation),
    { schemaVersion: 1, records: [profile] });
});

test("rejects profile sidecars with mismatched identity, project, settings, or module results", () => {
  assert.throws(() => validateVitestExecutionProfileSidecar({ schemaVersion: 1, records: [{
    ...profile, identity: { ...profile.identity, runId: "different-run" },
  }] }, expectation), /identity does not match/);
  assert.throws(() => validateVitestExecutionProfileSidecar({ schemaVersion: 1, records: [profile] }, {
    ...expectation, reportedProjects: ["other-project"],
  }), /omits project/);
  assert.throws(() => validateVitestExecutionProfileSidecar({ schemaVersion: 1, records: [{
    ...profile, settings: { ...profile.settings, isolate: "true" },
  }] }, expectation), /invalid shape or value/);
  assert.throws(() => validateVitestExecutionProfileSidecar({ schemaVersion: 1, records: [{
    ...profile, modules: [{ moduleId: "other.test.ts", startedAtMs: 100, endedAtMs: 140 }],
  }] }, expectation), /does not appear in the Vitest JSON result/);
});

test("rejects unexpected profile data and non-numeric or unsafe module observations", () => {
  for (const invalid of [
    { ...profile, environment: { forbidden: "sensitive" } },
    { ...profile, settings: { ...profile.settings, argv: [] } },
    { ...profile, modules: [{ moduleId: "example.unit.test.ts", startedAtMs: null, endedAtMs: 120 }] },
    { ...profile, modules: [{ moduleId: "other/../example.unit.test.ts", startedAtMs: 110, endedAtMs: 120 }] },
  ]) {
    assert.throws(() => validateVitestExecutionProfileSidecar({ schemaVersion: 1, records: [invalid] }, expectation),
      /invalid shape or value/);
  }
});

test("Vitest reporter records resolved project settings and completed module timings", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "monoatlas-vitest-profile-"));
  const output = path.join(directory, "profile.json");
  const previousReport = process.env.MONOATLAS_VITEST_PROFILE_REPORT;
  const previousContext = process.env.MONOATLAS_VITEST_PROFILE_CONTEXT;
  process.env.MONOATLAS_VITEST_PROFILE_REPORT = output;
  process.env.MONOATLAS_VITEST_PROFILE_CONTEXT = JSON.stringify({
    runId: "run-1", suiteId: "suite-1", variantId: "linux", shard: "default",
    inputFingerprint: "sha256:inputs", runnerVersion: "5.1.2", adapterVersion: "1.0.0", root: directory,
  });

  try {
    const config = {
      name: "unit", pool: "forks", isolate: true, fileParallelism: true,
      sequence: { concurrent: false }, maxWorkers: "75%", maxConcurrency: 5,
      coverage: { enabled: true, provider: "v8" },
    };
    const reporter = new VitestAttemptReporter();
    reporter.onInit({ projects: [{ config }], config });
    const moduleId = path.join(directory, "sample.unit.test.ts");
    const module = { moduleId, project: { name: "unit", config } };
    reporter.onTestModuleStart(module);
    reporter.onTestModuleEnd(module);
    reporter.onTestRunEnd([module], [], "failed");

    const sidecar = JSON.parse(await fs.readFile(output, "utf8")) as {
      schemaVersion: number;
      records: VitestExecutionProfileEvidence[];
    };
    assert.equal(sidecar.schemaVersion, 1);
    assert.equal(sidecar.records.length, 1);
    assert.deepEqual(sidecar.records[0].settings, {
      pool: "forks", isolate: true, fileParallelism: true, sequenceConcurrent: false, maxWorkers: "75%", maxConcurrency: 5,
    });
    assert.equal(sidecar.records[0].coverageMode, "v8");
    assert.equal(sidecar.records[0].complete, true);
    assert.equal(sidecar.records[0].modules?.length, 1);
    assert.ok((sidecar.records[0].modules?.[0].endedAtMs ?? 0) >= (sidecar.records[0].modules?.[0].startedAtMs ?? Infinity));
  } finally {
    if (previousReport === undefined) delete process.env.MONOATLAS_VITEST_PROFILE_REPORT;
    else process.env.MONOATLAS_VITEST_PROFILE_REPORT = previousReport;
    if (previousContext === undefined) delete process.env.MONOATLAS_VITEST_PROFILE_CONTEXT;
    else process.env.MONOATLAS_VITEST_PROFILE_CONTEXT = previousContext;
    await fs.rm(directory, { recursive: true, force: true });
  }
});
