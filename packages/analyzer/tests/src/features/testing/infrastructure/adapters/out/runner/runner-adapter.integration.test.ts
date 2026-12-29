/*
 * @scenario-id real-local-test-runner-adapters
 * @targets package:analyzer#responsibility:src/features/testing/infrastructure/adapters/out/runner
 * @scenario Managed test suites return evidence from their installed test runners.
 * @flow Suite declaration → runner discovery → isolated execution → normalized report.
 * @expect Selected test files, case attempts, setup errors and available coverage remain attributable to the declared suite.
 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { test } from "vitest";

import { createTestingUseCases } from "#src/features/testing/application/use-cases.js";
import { evaluateTestExecution } from "#src/features/testing/domain/test-evidence.js";
import type { TestCoverageReport } from "#src/features/testing/domain/test-evidence.types.js";
import { discoverTestSuite, runTestSuite } from "#src/features/testing/infrastructure/adapters/out/runner/runner-adapter.js";
import { runProcess } from "#src/features/testing/infrastructure/runner/process.js";
import { testingOwner, testingSuite } from "#tests/support/testing-system.js";

type LocalRunner = "node-test" | "vitest" | "playwright";
type Suite = NonNullable<Parameters<typeof evaluateTestExecution>[0]["suite"]>;
type FixtureSuite = { -readonly [Key in keyof Suite]: Suite[Key] } & {
  files: { include: string[]; exclude: string[] };
  expectedFiles: string[];
  retryPolicy: { retries: number };
};

function measuredFiles(coverage: { files?: readonly object[] }) {
  assert.ok(coverage.files);
  return coverage.files.filter((file): file is TestCoverageReport["files"][number] =>
    "path" in file && typeof file.path === "string");
}

const root = process.cwd();

function suite(runner: LocalRunner, directory: string, config: string | null, runnerVersion: string): FixtureSuite {
  const file = `${path.relative(root, directory).split(path.sep).join("/")}/sample.unit.test.js`;
  return { id: `${runner}-adapter`, owner: "repository", kind: "unit", runner, runnerVersion,
    bridgeVersion: null, cwd: ".", config, command: null,
    retryPolicy: { retries: 0 }, requiredCapabilities: ["discovery", "results"],
    files: { include: [file], exclude: [] }, expectedFiles: [file], timeoutMs: 45_000,
    environment: "node", participants: [], variants: [{ id: "default", required: true, project: null, platform: "any", shards: ["default"] }],
    prerequisites: [], coverage: { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] },
  };
}

async function fixture(runner: LocalRunner) {
  const directory = await fs.mkdtemp(path.join(root, `.tmp-test-adapter-${runner}-`));
  const testFile = path.join(directory, "sample.unit.test.js");
  const configs = {
    vitest: `import { defineConfig } from "vitest/config"; export default defineConfig({ root: ${JSON.stringify(root)}, test: { include: [${JSON.stringify(`${path.relative(root, directory).split(path.sep).join("/")}/*.unit.test.js`)}] } });\n`,
    playwright: `import { defineConfig } from "@playwright/test"; export default defineConfig({ testDir: ".", testMatch: "**/*.unit.test.js" });\n`,
  };
  const sources = {
    vitest: `import { test, expect } from "vitest"; test("vitest reports a passing case", () => expect(2 + 2).toBe(4));\n`,
    playwright: `import { test, expect } from "@playwright/test"; test("playwright reports a passing case", () => expect(2 + 2).toBe(4));\n`,
    "node-test": `import { test } from "node:test"; import assert from "node:assert/strict"; import { value } from "./source.js"; test("node reports a passing case", () => assert.equal(value(), 4));\n`,
  };
  await fs.writeFile(testFile, sources[runner]);
  if (runner === "node-test") {
    await fs.writeFile(path.join(directory, "source.js"), "export function value() { return 2 + 2; }\n");
    await fs.writeFile(path.join(directory, "unused.js"), "export function unused(value) { return value ? 'yes' : 'no'; }\n");
  }
  const config = runner === "node-test" ? null : `${path.relative(root, directory).split(path.sep).join("/")}/${runner}.config.mjs`;
  if (config && runner !== "node-test") await fs.writeFile(path.join(root, config), configs[runner]);
  const version = runner === "vitest" ? "5.1.2" : runner === "playwright" ? "1.64.1" : process.version.replace(/^v/, "");
  return { directory, config, value: suite(runner, directory, config, version), cleanup: async () => {
    await fs.rm(directory, { recursive: true, force: true });
    if (config) await fs.rm(path.join(root, config), { force: true });
  } };
}

async function externalCounter() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "monoatlas-node-retry-counter-"));
  const file = path.join(directory, "counter.json");
  return {
    file,
    read: async () => JSON.parse(await fs.readFile(file, "utf8")) as Record<string, number>,
    cleanup: async () => fs.rm(directory, { recursive: true, force: true }),
  };
}

function counterSource(file: string) {
  return `import fs from "node:fs";\nconst counterFile = ${JSON.stringify(file)};\n` +
    `function next(key) { let state = {}; try { state = JSON.parse(fs.readFileSync(counterFile, "utf8")); } catch {} ` +
    `state[key] = (state[key] ?? 0) + 1; fs.writeFileSync(counterFile, JSON.stringify(state)); return state[key]; }\n`;
}

test("Vitest measures repository globs from a nested suite and includes unimported sources", async () => {
  const sample = await fixture("vitest");
  try {
    const dir = path.relative(root, sample.directory).split(path.sep).join("/");
    await fs.writeFile(path.join(sample.directory, "vitest.config.mjs"), "export default {};");
    await fs.writeFile(path.join(sample.directory, "source.js"), "export const value = 42;");
    await fs.writeFile(path.join(sample.directory, "unused.js"), "export const unused = 0;");
    await fs.writeFile(path.join(sample.directory, "sample.unit.test.js"),
      'import { test, expect } from "vitest"; import { value } from "./source.js"; test("value", () => expect(value).toBe(42));');
    sample.value.cwd = dir;
    sample.value.coverage = { mode: "report", metrics: ["lines"], thresholds: {},
      include: [`${dir}/source.js`, `${dir}/unused.js`], exclude: [] };
    const result = await runTestSuite({ root, suite: sample.value, variant: sample.value.variants[0] });
    assert.equal(result.coverage.status, "observed", JSON.stringify({ errors: result.errors, coverage: result.coverage }));
    assert.deepEqual(measuredFiles(result.coverage).map(file => file.path).sort(), [`${dir}/source.js`, `${dir}/unused.js`]);
  } finally { await sample.cleanup(); }
});

test("Node keeps an empty selected file visible without inventing an active case", async () => {
  const sample = await fixture("node-test");
  try {
    await fs.writeFile(path.join(sample.directory, "sample.unit.test.js"), "export const empty = true;\n");
    const selected = sample.value.expectedFiles[0];
    const discovery = await discoverTestSuite({ root, suite: sample.value, variant: sample.value.variants[0] });
    assert.ok(discovery.discovery.selectedFiles.includes(selected));
    assert.deepEqual(discovery.discovery.cases, []);
    const run = await runTestSuite({ root, suite: sample.value, variant: sample.value.variants[0] });
    assert.ok(run.discovery.selectedFiles.includes(selected));
    assert.deepEqual(run.attempts, []);
    assert.ok(evaluateTestExecution({ suite: sample.value, variant: sample.value.variants[0], evidence: run }).reasons.includes("no-active-cases"));
  } finally { await sample.cleanup(); }
});

test("worker policy caps reach each native runner invocation", async () => {
  const previousLimit = process.env.MONOATLAS_TEST_WORKERS;
  process.env.MONOATLAS_TEST_WORKERS = "1";
  try {
    for (const runner of ["node-test", "vitest", "playwright"] as const) {
      const sample = await fixture(runner);
      try {
        const source = runner === "node-test"
          ? `import { test } from "node:test"; import assert from "node:assert/strict"; test("worker cap", () => assert.ok(process.execArgv.includes("--test-concurrency=1")));\n`
          : runner === "playwright"
            ? `import { test, expect } from "@playwright/test"; test("worker cap", async ({}, testInfo) => expect(testInfo.config.workers).toBe(1));\n`
            : `import { test, expect } from "vitest"; test("worker cap", () => expect(1).toBe(1));\n`;
        await fs.writeFile(path.join(sample.directory, "sample.unit.test.js"), source);
        const suite = { ...sample.value, executionPolicy: {
          environmentProof: "none" as const, maxWorkers: 2, maxConcurrency: runner === "vitest" ? 1 : null, budget: null,
        } };
        const result = await runTestSuite({ root, suite, variant: suite.variants[0] });
        assert.equal(result.execution.result, "passed", `${runner}: ${JSON.stringify(result.errors)}`);
        assert.equal(result.executionBudget?.decision.limits.user, 1);
        assert.equal(result.executionBudget?.applied.maxWorkers, 1);
        assert.equal(result.executionBudget?.applied.maxConcurrency, runner === "vitest" ? 1 : null);
        if (runner === "vitest") assert.equal(result.executionProfiles?.[0]?.settings.maxWorkers, 1);
      } finally { await sample.cleanup(); }
    }
  } finally {
    if (previousLimit === undefined) delete process.env.MONOATLAS_TEST_WORKERS;
    else process.env.MONOATLAS_TEST_WORKERS = previousLimit;
  }
});

test("Node preserves collection failure stderr for a missing imported module", async () => {
  const sample = await fixture("node-test");
  try {
    await fs.writeFile(path.join(sample.directory, "sample.unit.test.js"), `
      import { missingValue } from "./missing-module.js";
      import test from "node:test";
      test("cannot collect", () => missingValue());
    `);

    const result = await runTestSuite({ root, suite: sample.value, variant: sample.value.variants[0] });
    assert.notEqual(result.execution.result, "passed");
    assert.equal(result.execution.status, "error");
    const collectionError = result.errors.find(({ code }) => code === "TEST_COLLECTION_ERROR");
    assert.equal(collectionError?.phase, "collection");
    assert.match(collectionError?.message ?? JSON.stringify(result.errors), /ERR_MODULE_NOT_FOUND/);
    assert.match(collectionError?.message ?? JSON.stringify(result.errors), /missing-module\.js/);

    assert.ok(result.fingerprint.value);
    const snapshot = { ...result.fingerprint, value: result.fingerprint.value, algorithm: "sha256" as const };
    const useCases = createTestingUseCases({
      resolveSystem: () => ({ testingSystem: {
        apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1",
        suites: [testingSuite(sample.value)], owners: [testingOwner()], quarantine: [], gates: [], requirements: [], deviations: [],
      } }),
      repository: {
        inventory: () => [],
        fingerprint: () => snapshot,
        evaluate: () => ({ findings: [] }),
      },
      runner: { discoverTestSuite: () => { throw new Error("Unexpected discovery"); }, runTestSuite: () => result },
    });
    const publicRun = await useCases.run({ root, config: {}, suiteId: sample.value.id, variantId: "default" });
    assert.equal(publicRun.status, "execution-error");
    assert.equal(publicRun.exitCode, 2);
    assert.ok("runs" in publicRun && publicRun.runs);
    assert.ok(publicRun.runs[0].errors?.some(({ code, phase }) => code === "TEST_COLLECTION_ERROR" && phase === "collection"));
  } finally { await sample.cleanup(); }
});

test("Node stderr output from a passing test does not become a runner failure", async () => {
  const sample = await fixture("node-test");
  try {
    await fs.writeFile(path.join(sample.directory, "sample.unit.test.js"), `
      import { test } from "node:test";
      import assert from "node:assert/strict";
      test("logs a diagnostic and passes", () => {
        console.error("intentional test stderr");
        assert.equal(20 + 22, 42);
      });
    `);

    const result = await runTestSuite({ root, suite: sample.value, variant: sample.value.variants[0] });
    assert.equal(result.execution.result, "passed", JSON.stringify(result.errors));
    assert.deepEqual(result.errors, []);
    assert.equal(result.attempts[0]?.status, "passed");
  } finally { await sample.cleanup(); }
});

test("external bridges retain real discovery and reject an omitted terminal case", async () => {
  const sample = await fixture("node-test");
  try {
    const selected = sample.value.expectedFiles[0];
    const bridge = path.join(sample.directory, "bridge.mjs");
    await fs.writeFile(bridge, `import fs from "node:fs";
const request = JSON.parse(fs.readFileSync(process.env.MONOATLAS_TEST_BRIDGE_INPUT, "utf8"));
const file = ${JSON.stringify(selected)};
const cases = ["first", "omitted"].map(id => ({ id, file, title: id }));
const now = new Date().toISOString();
fs.writeFileSync(process.env.MONOATLAS_TEST_BRIDGE_OUTPUT, JSON.stringify({
  apiVersion: request.apiVersion, runId: request.runId, tool: { id: "bridge-fixture", version: "1.0.0" },
  scope: request.scope, fingerprint: request.fingerprint,
  discovery: { level: "cases", selectedFiles: [file], cases },
  attempts: request.operation === "run" ? [{ caseId: "first", file, title: "first", attempt: 1, status: "passed" }] : [],
  execution: { status: "completed", exitCode: 0, startedAt: now, finishedAt: now },
}));
`);
    sample.value.runner = "external";
    sample.value.runnerVersion = "bridge-fixture/1.0.0";
    sample.value.bridgeVersion = "monoatlas.test-bridge/v1";
    sample.value.command = { executable: process.execPath, args: [bridge] };
    const discovery = await discoverTestSuite({ root, suite: sample.value, variant: sample.value.variants[0] });
    assert.deepEqual(discovery.discovery.cases.map(({ id }) => id), ["first", "omitted"]);
    const run = await runTestSuite({ root, suite: sample.value, variant: sample.value.variants[0] });
    assert.notEqual(run.execution.result, "passed");
    assert.ok(run.errors.some(({ code, message }) => code === "TEST_BRIDGE_INVALID" && /omitted.*omitted/.test(message)), JSON.stringify(run.errors));
  } finally { await sample.cleanup(); }
});

test("Node executes erasable TypeScript through its native loader and records real coverage", async () => {
  const sample = await fixture("node-test");
  try {
    const file = sample.value.expectedFiles[0].replace(/\.js$/, ".ts");
    await fs.rm(path.join(sample.directory, "sample.unit.test.js"));
    await fs.writeFile(path.join(root, file), 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { total } from "./total.ts";\ntest("native TypeScript adds tax", () => assert.equal(total(20, 2), 22));\n');
    const source = `${path.relative(root, sample.directory).split(path.sep).join("/")}/total.ts`;
    await fs.writeFile(path.join(root, source), "export function total(subtotal: number, tax: number): number {\n  return subtotal + tax;\n}\n");
    sample.value.files.include = [file];
    sample.value.expectedFiles = [file];
    sample.value.coverage = { mode: "report", metrics: ["lines", "functions"], thresholds: {}, include: [source], exclude: [] };
    const discovered = await discoverTestSuite({ root, suite: sample.value, variant: sample.value.variants[0] });
    assert.deepEqual(discovered.discovery.selectedFiles, [file]);
    const result = await runTestSuite({ root, suite: sample.value, variant: sample.value.variants[0] });
    assert.equal(result.execution.result, "passed", JSON.stringify(result.errors));
    assert.equal(result.attempts.length, 1);
    assert.equal(result.attempts[0].status, "passed");
    assert.equal(result.coverage.status, "observed", JSON.stringify(result.coverage));
    const measured = measuredFiles(result.coverage).find(({ path: filename }) => filename === source);
    assert.ok(measured?.lines && measured.lines.covered > 0);
    assert.equal(measured.functions?.covered, 1);
  } finally { await sample.cleanup(); }
});

test("Node never passes an unsupported TSX loader as an empty successful suite", async () => {
  const sample = await fixture("node-test");
  try {
    const file = sample.value.expectedFiles[0].replace(/\.js$/, ".tsx");
    await fs.rm(path.join(sample.directory, "sample.unit.test.js"));
    await fs.writeFile(path.join(root, file), 'import test from "node:test";\nimport assert from "node:assert/strict";\nconst view = <div />;\ntest("requires an unsupported TSX loader", () => assert.ok(view));\n');
    sample.value.files.include = [file];
    sample.value.expectedFiles = [file];
    const result = await runTestSuite({ root, suite: sample.value, variant: sample.value.variants[0] });
    assert.notEqual(result.execution.result, "passed");
    assert.ok(result.errors.length > 0 || result.attempts.some(({ status }) => status === "failed"), JSON.stringify(result));
  } finally { await sample.cleanup(); }
});

test("Node reports an unsupported custom preloader before starting tests", async () => {
  const sample = await fixture("node-test");
  const previous = process.env.NODE_OPTIONS;
  try {
    process.env.NODE_OPTIONS = `${previous ?? ""} --import=data:text/javascript,void%200`;
    const result = await runTestSuite({ root, suite: sample.value, variant: sample.value.variants[0] });
    assert.deepEqual(result.attempts, []);
    assert.ok(result.errors.some(({ code }) => code === "TEST_NODE_LOADER_UNSUPPORTED"));
    assert.notEqual(result.execution.result, "passed");
  } finally {
    if (previous === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = previous;
    await sample.cleanup();
  }
});

test("Vitest records every failed retry and keeps test.fails as expected-failure", async () => {
  const sample = await fixture("vitest");
  const testFile = path.join(sample.directory, "sample.unit.test.js");
  await fs.writeFile(testFile, `import { test, expect } from "vitest";\nlet runs = 0;\n` +
    `test("passes only after retry", () => { runs += 1; if (runs === 1) throw new Error("first attempt failed"); expect(runs).toBe(2); });\n` +
    `test.fails("documented expected failure", () => { throw new Error("expected failure"); });\n`);
  sample.value.retryPolicy = { retries: 1 };
  try {
    const result = await runTestSuite({ root, suite: sample.value, variant: { id: "default", shard: "default" } });
    assert.equal(result.execution.status, "completed", JSON.stringify(result.errors));
    assert.equal(result.execution.result, "flaky", JSON.stringify({ attempts: result.attempts, errors: result.errors }));
    assert.equal(result.retryPolicy.observed, 1);
    const flaky = result.attempts.filter(({ title }) => title?.endsWith("passes only after retry"));
    assert.deepEqual(flaky.map(({ attempt, status }) => [attempt, status]), [[1, "failed"], [2, "passed"]]);
    const expectedFailures = result.attempts.filter(({ title }) => title?.endsWith("documented expected failure"));
    assert.ok(expectedFailures.length > 0);
    assert.ok(expectedFailures.every((attempt) => attempt.status === "expected-failure" && "expectedStatus" in attempt && attempt.expectedStatus === "failed"));
  } finally { await sample.cleanup(); }
});

test("Vitest setup failures remain execution errors", async () => {
  const vitestSample = await fixture("vitest");
  try {
    await fs.writeFile(path.join(vitestSample.directory, "sample.unit.test.js"),
      `import { beforeAll, test } from "vitest"; beforeAll(() => { throw new Error("fixture setup failed"); }); test("blocked by setup", () => {});\n`);
    const vitestResult = await runTestSuite({ root, suite: vitestSample.value, variant: { id: "default", shard: "default" } });
    assert.equal(vitestResult.execution.status, "error");
    assert.ok(vitestResult.errors.some(({ code, message }) => code === "TEST_SETUP_ERROR" && message.includes("fixture setup failed")));
  } finally { await vitestSample.cleanup(); }
});

test("Node retries rerun the whole native suite and retain each stable case attempt", async () => {
  const sample = await fixture("node-test");
  const counter = await externalCounter();
  const source = `${path.relative(root, sample.directory).split(path.sep).join("/")}/source.js`;
  try {
    await fs.writeFile(path.join(sample.directory, "source.js"),
      "export function route(attempt) { if (attempt === 1) return 'initial'; return 'retry'; }\n");
    await fs.writeFile(path.join(sample.directory, "sample.unit.test.js"), `${counterSource(counter.file)}
import { test } from "node:test";
import assert from "node:assert/strict";
import { route } from "./source.js";
test("fails once then passes", () => {
  const attempt = next("flaky");
  assert.equal(route(attempt), attempt === 1 ? "initial" : "retry");
  if (attempt === 1) throw new Error("first native attempt failed");
});
test("a passing case is rerun with the suite", () => { assert.ok(next("passing") > 0); });
test.skip("Node skip directive is retained", () => { throw new Error("a skipped case must not run"); });
test.todo("Node todo directive is retained", () => { throw new Error("a todo case is not passing evidence"); });
if (typeof test.failing === "function") test.failing("Node expected failure remains distinct", () => { throw new Error("expected failure"); });
`);
    sample.value.retryPolicy = { retries: 1 };
    sample.value.coverage = { mode: "report", metrics: ["lines", "branches"], thresholds: {}, include: [source], exclude: [] };
    const result = await runTestSuite({ root, suite: sample.value, variant: { id: "default", shard: "default" } });
    assert.equal(result.execution.status, "completed", JSON.stringify(result.errors));
    assert.equal(result.execution.result, "flaky", JSON.stringify({ attempts: result.attempts, errors: result.errors }));
    assert.equal(result.retryPolicy.observed, 1);
    assert.equal(result.inputsUnchanged, true, "the external retry counter must not change the suite fingerprint");

    const flaky = result.attempts.filter(({ title }) => title?.endsWith("fails once then passes"));
    assert.deepEqual(flaky.map(({ attempt, status }) => [attempt, status]), [[1, "failed"], [2, "passed"]]);
    assert.equal(new Set(flaky.map(({ caseId }) => caseId)).size, 1, "a case keeps the same ID across fresh Node processes");
    assert.equal(new Set(flaky.map(({ runnerRunId }) => runnerRunId)).size, 2, "each whole-suite process remains attributable");
    assert.deepEqual([...new Set(flaky.map(({ suiteAttempt }) => suiteAttempt))], [1, 2]);

    const passing = result.attempts.filter(({ title }) => title?.endsWith("a passing case is rerun with the suite"));
    assert.deepEqual(passing.map(({ attempt, status }) => [attempt, status]), [[1, "passed"], [2, "passed"]]);
    assert.equal(new Set(passing.map(({ caseId }) => caseId)).size, 1);
    const skipped = result.attempts.filter(({ title }) => title?.endsWith("Node skip directive is retained"));
    assert.deepEqual(skipped.map(({ attempt, status }) => [attempt, status]), [[1, "skipped"], [2, "skipped"]]);
    const todos = result.attempts.filter(({ title }) => title?.endsWith("Node todo directive is retained"));
    assert.deepEqual(todos.map(({ attempt, status }) => [attempt, status]), [[1, "todo"], [2, "todo"]]);
    const expectedFailures = result.attempts.filter(({ title }) => title?.endsWith("Node expected failure remains distinct"));
    assert.ok(expectedFailures.length === 0 || expectedFailures.every((attempt) =>
      attempt.status === "expected-failure" && "expectedStatus" in attempt && attempt.expectedStatus === "failed"), JSON.stringify(expectedFailures));
    assert.deepEqual(await counter.read(), { flaky: 2, passing: 2 }, "the retry executes every case in the selected Node suite");

    const metrics = measuredFiles(result.coverage).find(({ path: file }) => file === source);
    assert.ok(metrics, JSON.stringify(result.coverage));
    assert.equal(metrics.hits?.lines?.["1"], 2, JSON.stringify({ lines: metrics.lines, hits: metrics.hits }));

    const variant = sample.value.variants[0];
    assert.ok(result.fingerprint.value);
    const gate = evaluateTestExecution({ suite: sample.value, variant, expectedFingerprint: { value: result.fingerprint.value },
      evidence: { ...result, suiteId: sample.value.id, variantId: variant.id, status: result.execution.status,
        startedAt: result.execution.startedAt, finishedAt: result.execution.finishedAt,
        trust: { status: "local" }, shards: [{ id: "default", status: result.execution.status }], cases: result.attempts } });
    assert.equal(gate.passed, false, JSON.stringify(gate));
    assert.ok(gate.reasons.some((reason) => reason.startsWith("flaky-case:")), JSON.stringify(gate.reasons));
    assert.ok(gate.reasons.some((reason) => reason.startsWith("skipped-case:")), JSON.stringify(gate.reasons));
    assert.ok(gate.reasons.some((reason) => reason.startsWith("todo-case:")), JSON.stringify(gate.reasons));
  } finally {
    await sample.cleanup();
    await counter.cleanup();
  }
});

test("Node distinguishes identical subtests registered at one location under different parents", async () => {
  const sample = await fixture("node-test");
  try {
    await fs.writeFile(path.join(sample.directory, "sample.unit.test.js"), `
import { test } from "node:test";
for (const mode of ["stop", "disconnect"]) test(mode, async t => {
  await t.test("platform check", { skip: true }, () => {});
});
`);
    const result = await runTestSuite({ root, suite: sample.value, variant: { id: "default", shard: "default" } });
    assert.equal(result.execution.status, "completed", JSON.stringify(result.errors));
    const children = result.attempts.filter(({ status }) => status === "skipped");
    assert.deepEqual(children.map(({ title }) => title).sort(), ["disconnect > platform check", "stop > platform check"]);
    assert.equal(new Set(children.map(({ caseId }) => caseId)).size, 2);
    assert.ok(children.every(({ attempt }) => attempt === 1));
  } finally {
    await sample.cleanup();
  }
});

test("Node rejects repeated subtests when the entire parent path and source location collide", async () => {
  const sample = await fixture("node-test");
  try {
    await fs.writeFile(path.join(sample.directory, "sample.unit.test.js"), `
import { test } from "node:test";
for (let index = 0; index < 2; index++) test("same", async t => {
  await t.test("platform check", () => {});
});
`);
    const result = await runTestSuite({ root, suite: sample.value, variant: { id: "default", shard: "default" } });
    assert.equal(result.execution.status, "error", JSON.stringify(result.errors));
    assert.ok(result.errors.some(({ code }) => code === "TEST_NODE_CASE_ID_COLLISION"), JSON.stringify(result.errors));
  } finally {
    await sample.cleanup();
  }
});

test("Node persistent failures stop at the retry limit and retain every process attempt", async () => {
  const sample = await fixture("node-test");
  const counter = await externalCounter();
  try {
    await fs.writeFile(path.join(sample.directory, "sample.unit.test.js"), `${counterSource(counter.file)}
import { test } from "node:test";
test("keeps failing", () => { next("failing"); throw new Error("persistent native failure"); });
`);
    sample.value.retryPolicy = { retries: 2 };
    const result = await runTestSuite({ root, suite: sample.value, variant: { id: "default", shard: "default" } });
    assert.equal(result.execution.status, "completed", JSON.stringify(result.errors));
    assert.equal(result.execution.result, "failed");
    assert.equal(result.retryPolicy.observed, 2);
    assert.deepEqual(result.attempts.map(({ attempt, status, suiteAttempt }) => [attempt, status, suiteAttempt]), [
      [1, "failed", 1], [2, "failed", 2], [3, "failed", 3],
    ]);
    assert.equal(new Set(result.attempts.map(({ runnerRunId }) => runnerRunId)).size, 3);
    assert.deepEqual(await counter.read(), { failing: 3 });
  } finally {
    await sample.cleanup();
    await counter.cleanup();
  }
});

test("Node retries fail closed when dynamic discovery changes between suite processes", async () => {
  const sample = await fixture("node-test");
  const counter = await externalCounter();
  try {
    await fs.writeFile(path.join(sample.directory, "sample.unit.test.js"), `${counterSource(counter.file)}
import { test } from "node:test";
const state = (() => { try { return JSON.parse(fs.readFileSync(${JSON.stringify(counter.file)}, "utf8")).dynamic ?? 0; } catch { return 0; } })();
if (state === 0) test("initial dynamic case", () => { next("dynamic"); throw new Error("request suite retry"); });
else test("replacement dynamic case", () => { next("dynamic"); });
`);
    sample.value.retryPolicy = { retries: 1 };
    const result = await runTestSuite({ root, suite: sample.value, variant: { id: "default", shard: "default" } });
    assert.equal(result.execution.status, "error", JSON.stringify({ errors: result.errors, attempts: result.attempts }));
    assert.equal(result.errors.filter(({ code }) => code === "TEST_NODE_RETRY_CASE_SET_CHANGED").length, 1, JSON.stringify(result.errors));
    assert.equal(result.execution.result, "error");
    assert.equal(result.retryPolicy.observed, 0, "no single test case was safely identified as having a second attempt");
    assert.equal(result.attempts.length, 2, "both actual process outcomes remain visible without joining unlike cases");
    assert.notEqual(result.attempts[0].caseId, result.attempts[1].caseId);
    assert.deepEqual(await counter.read(), { dynamic: 2 });
  } finally {
    await sample.cleanup();
    await counter.cleanup();
  }
});

test("Node hook and setup errors are non-retryable", async () => {
  const sample = await fixture("node-test");
  const counter = await externalCounter();
  try {
    await fs.writeFile(path.join(sample.directory, "sample.unit.test.js"), `${counterSource(counter.file)}
import { before, test } from "node:test";
before(() => { next("setup"); throw new Error("fixture setup failed"); });
test("blocked by setup", () => {});
`);
    sample.value.retryPolicy = { retries: 2 };
    const result = await runTestSuite({ root, suite: sample.value, variant: { id: "default", shard: "default" } });
    assert.equal(result.retryPolicy.observed, 0);
    assert.equal((await counter.read()).setup, 1);
    assert.ok(result.errors.length > 0 || result.attempts.some(({ status }) => status === "failed"), JSON.stringify(result));
  } finally {
    await sample.cleanup();
    await counter.cleanup();
  }
});

test("Node timeout and cancellation do not start another suite attempt", async () => {
  const timedSample = await fixture("node-test");
  const timedCounter = await externalCounter();
  try {
    await fs.writeFile(path.join(timedSample.directory, "sample.unit.test.js"), `${counterSource(timedCounter.file)}
import { test } from "node:test";
test("waits past the suite deadline", () => { next("timeout"); return new Promise(resolve => setTimeout(resolve, 60_000)); });
`);
    timedSample.value.retryPolicy = { retries: 2 };
    timedSample.value.timeoutMs = 3_000;
    const result = await runTestSuite({ root, suite: timedSample.value, variant: { id: "default", shard: "default" } });
    assert.equal(result.execution.status, "timeout", JSON.stringify({ errors: result.errors, execution: result.execution }));
    assert.equal((await timedCounter.read()).timeout, 1);
    assert.equal(result.retryPolicy.observed, 0);
  } finally {
    await timedSample.cleanup();
    await timedCounter.cleanup();
  }

  const cancelledSample = await fixture("node-test");
  const cancelledCounter = await externalCounter();
  const controller = new AbortController();
  try {
    await fs.writeFile(path.join(cancelledSample.directory, "sample.unit.test.js"), `${counterSource(cancelledCounter.file)}
import { test } from "node:test";
test("waits until cancelled", () => { next("cancelled"); return new Promise(resolve => setTimeout(resolve, 60_000)); });
`);
    cancelledSample.value.retryPolicy = { retries: 2 };
    const running = runTestSuite({ root, suite: cancelledSample.value, variant: { id: "default", shard: "default" }, signal: controller.signal });
    for (let attempt = 0; attempt < 200 && !(await fs.stat(cancelledCounter.file).catch(() => null)); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    controller.abort();
    const result = await running;
    assert.equal(result.execution.status, "cancelled", JSON.stringify({ errors: result.errors, execution: result.execution }));
    assert.equal((await cancelledCounter.read()).cancelled, 1);
    assert.equal(result.retryPolicy.observed, 0);
  } finally {
    await cancelledSample.cleanup();
    await cancelledCounter.cleanup();
  }
});

test("Node coverage fingerprints the analyzer converter outside the consumer without admitting external project inputs", async () => {
  const repository = await fs.mkdtemp(path.join(os.tmpdir(), "monoatlas-node-coverage-"));
  try {
    const file = "sample.unit.test.js";
    await fs.writeFile(path.join(repository, file), 'import test from "node:test"; import "./source.js"; test("runs", () => {});\n');
    await fs.writeFile(path.join(repository, "source.js"), "export const value = 42;\n");
    const declared = suite("node-test", repository, null, process.versions.node);
    declared.expectedFiles = [file];
    declared.files.include = [file];
    const run = (fingerprintInputs: string[] = []) => runTestSuite({ root: repository, suite: { ...declared, fingerprintInputs }, variant: declared.variants[0] });
    const converter = "runner-package:v8-to-istanbul";
    const plain = await run();
    assert.equal(plain.execution.result, "passed", JSON.stringify(plain.errors));
    assert.ok(!plain.fingerprint.inputs?.some((input) => input.path === converter));
    declared.coverage = { mode: "report", metrics: ["lines"], thresholds: {}, include: ["source.js"], exclude: [] };
    const covered = await run();
    assert.equal(covered.execution.result, "passed", JSON.stringify(covered.errors));
    assert.equal(covered.coverage.status, "observed");
    assert.match(covered.fingerprint.inputs?.find((input) => input.path === converter)?.sha256 ?? "", /^[a-f0-9]{64}$/);
    const invalid = await run(["../external.json"]);
    assert.ok(invalid.errors.some(({ message }) => message.includes("Fingerprint path escapes the repository")));
  } finally { await fs.rm(repository, { recursive: true, force: true }); }
});

test("node-test adapter normalizes its real per-file coverage events", async () => {
  const sample = await fixture("node-test");
  const source = `${path.relative(root, sample.directory).split(path.sep).join("/")}/source.js`;
  const unused = `${path.relative(root, sample.directory).split(path.sep).join("/")}/unused.js`;
  sample.value.coverage = { mode: "report", metrics: ["lines", "statements"], thresholds: {}, include: [source, unused], exclude: [] };
  try {
    const result = await runTestSuite({ root, suite: sample.value, variant: { id: "default", shard: "default" } });
    assert.equal(result.execution.status, "completed", JSON.stringify(result.errors));
    assert.equal(result.coverage.status, "observed", JSON.stringify({ coverage: result.coverage, errors: result.errors, execution: result.execution }));
    assert.ok(measuredFiles(result.coverage).some(({ path: file }) => file === source), JSON.stringify(result.coverage.files));
    const metrics = measuredFiles(result.coverage).find(({ path: file }) => file === source);
    assert.ok(metrics?.lines && metrics.lines.total > 0);
    assert.ok(metrics.statements && metrics.statements.total > 0, JSON.stringify(metrics));
    assert.ok(metrics.sourceHash);
    assert.match(metrics.sourceHash, /^[a-f0-9]{64}$/);
    const unimported = measuredFiles(result.coverage).find(({ path: file }) => file === unused);
    assert.ok(unimported, "declared unimported source remains in the coverage denominator");
    assert.ok(unimported.statements && unimported.statements.total > 0);
    assert.equal(unimported.statements.covered, 0);
    assert.equal(result.coverage.fingerprint?.value, result.fingerprint.value);
  } finally { await sample.cleanup(); }
});

test("runner timeout and cancellation clean up spawned child processes", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "monoatlas-runner-tree-"));
  const marker = path.join(directory, "child.pid");
  const source = `const fs = require("node:fs"); const { spawn } = require("node:child_process"); const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" }); fs.writeFileSync(${JSON.stringify(marker)}, String(child.pid)); setInterval(() => {}, 1000);`;
  const normalExitSource = `const fs = require("node:fs"); const { spawn } = require("node:child_process"); const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" }); child.unref(); fs.writeFileSync(${JSON.stringify(marker)}, String(child.pid));`;
  const assertGone = async (pid: number) => {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      try { process.kill(pid, 0); } catch (error) { if (error instanceof Error && "code" in error && error.code === "ESRCH") return; throw error; }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.fail(`Child process ${pid} survived runner cleanup.`);
  };
  try {
    const completed = await runProcess({ executable: process.execPath, args: ["-e", normalExitSource], cwd: root, timeoutMs: 5000 });
    assert.equal(completed.status, "completed");
    await assertGone(Number(await fs.readFile(marker, "utf8")));
    await fs.rm(marker, { force: true });

    const timedOut = await runProcess({ executable: process.execPath, args: ["-e", source], cwd: root, timeoutMs: 350 });
    assert.equal(timedOut.status, "timeout");
    await assertGone(Number(await fs.readFile(marker, "utf8")));
    await fs.rm(marker, { force: true });

    const controller = new AbortController();
    const cancelledPromise = runProcess({ executable: process.execPath, args: ["-e", source], cwd: root, signal: controller.signal, timeoutMs: 5000 });
    for (let attempt = 0; attempt < 30 && !(await fs.stat(marker).catch(() => null)); attempt += 1) await new Promise((resolve) => setTimeout(resolve, 20));
    controller.abort();
    const cancelled = await cancelledPromise;
    assert.equal(cancelled.status, "cancelled");
    await assertGone(Number(await fs.readFile(marker, "utf8")));
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test("required environment is preflighted and secret values stay out of evidence", async () => {
  const sample = await fixture("node-test");
  const name = `MONOATLAS_TEST_RUNNER_SECRET_${process.pid}`;
  const previous = process.env[name];
  delete process.env[name];
  sample.value.environmentVariables = { [name]: { classification: "secret", required: true } };
  try {
    const missing = await runTestSuite({ root, suite: sample.value, variant: { id: "default", shard: "default" } });
    assert.equal(missing.execution.status, "error");
    assert.equal(missing.errors[0].code, "TEST_ENVIRONMENT_MISSING");

    process.env[name] = "test-only-secret-value";
    const executed = await runTestSuite({ root, suite: sample.value, variant: { id: "default", shard: "default" } });
    assert.equal(executed.execution.result, "passed");
    assert.ok(executed.observedFingerprint?.inputs);
    assert.deepEqual(executed.observedFingerprint.inputs.find(({ path: input }) => input === `env:${name}`),
      { path: `env:${name}`, status: "secret-present", classification: "secret" });
    assert.ok(executed.limitations.some((message) => message.includes(name)));
    assert.doesNotMatch(JSON.stringify(executed), /test-only-secret-value/);
  } finally {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
    await sample.cleanup();
  }
});

test("Playwright keeps a named project separate from multiple selected file filters", async () => {
  const sample = await fixture("playwright");
  const directory = path.relative(root, sample.directory).split(path.sep).join("/");
  try {
    assert.ok(sample.config);
    await fs.writeFile(path.join(root, sample.config), 'import { defineConfig } from "@playwright/test"; export default defineConfig({ testDir: ".", testMatch: "**/*.unit.test.js", projects: [{ name: "desktop project" }, { name: "other project" }] });\n');
    await fs.writeFile(path.join(sample.directory, "another(selected).unit.test.js"), 'import { test, expect } from "@playwright/test"; test("another selected case", () => expect(3 + 3).toBe(6));\n');
    await fs.writeFile(path.join(sample.directory, "another(selected).unit.test.js.extra.unit.test.js"), 'import { test } from "@playwright/test"; test("must stay outside the selected suite", () => { throw new Error("unselected test executed"); });\n');
    sample.value.expectedFiles.push(`${directory}/another(selected).unit.test.js`);
    sample.value.files.include = [...sample.value.expectedFiles];
    const result = await runTestSuite({ root, suite: sample.value,
      variant: { id: "default", project: "desktop project", shard: "default" } });
    assert.equal(result.execution.result, "passed", JSON.stringify(result.errors));
    assert.deepEqual(result.discovery.selectedFiles, [...sample.value.expectedFiles].sort());
    assert.equal(result.attempts.length, 2);
    assert.ok(result.attempts.every(({ status, project }) => status === "passed" && project === "desktop project"));
    assert.equal(result.inputsUnchanged, true);
  } finally { await sample.cleanup(); }
});

test("Playwright does not execute unrelated tests after discovery selects no suite files", async () => {
  const sample = await fixture("playwright");
  const marker = path.join(sample.directory, "must-not-execute");
  const directory = path.relative(root, sample.directory).split(path.sep).join("/");
  try {
    await fs.writeFile(path.join(sample.directory, "sample.unit.test.js"), `import fs from "node:fs"; import { test } from "@playwright/test"; test("unselected body", () => fs.writeFileSync(${JSON.stringify(marker)}, "executed"));\n`);
    sample.value.files.include = [`${directory}/missing.unit.test.js`];
    sample.value.expectedFiles = [...sample.value.files.include];
    const result = await runTestSuite({ root, suite: sample.value, variant: { id: "default", shard: "default" } });
    assert.equal(result.execution.status, "error");
    assert.ok(result.errors.some(({ code }) => code === "TEST_DISCOVERY_EMPTY"));
    assert.deepEqual(result.attempts, []);
    assert.equal(await fs.stat(marker).then(() => true, () => false), false);
  } finally { await sample.cleanup(); }
});

for (const runner of ["node-test", "vitest", "playwright"] as const) {
  test(`${runner} adapter discovers and executes the configured fixture`, async () => {
    const sample = await fixture(runner);
    try {
      const result = await runTestSuite({ root, suite: sample.value, variant: { id: "default", shard: "default" } });
      assert.equal(result.apiVersion, "monoatlas.test-run/v1");
      assert.equal(result.execution.status, "completed", JSON.stringify(result.errors));
      assert.equal(result.execution.result, "passed", JSON.stringify({ errors: result.errors, discovery: result.discovery, attempts: result.attempts, inputsUnchanged: result.inputsUnchanged }));
      assert.deepEqual(result.discovery.selectedFiles, [sample.value.expectedFiles[0]]);
      assert.equal(result.discovery.cases.length, 1);
      assert.equal(result.attempts.length, 1);
      assert.equal(result.attempts[0].status, "passed");
      assert.equal(result.inputsUnchanged, true);
    } finally { await sample.cleanup(); }
  });
}

test("Node shards revalidate the same complete candidate set without duplicate fingerprint paths", async () => {
  const sample = await fixture("node-test");
  try {
    const secondFile = path.join(sample.directory, "second.unit.test.js");
    await fs.writeFile(secondFile, 'import test from "node:test"; import assert from "node:assert/strict"; test("second", () => assert.equal(2, 2));\n');
    const relativeDirectory = path.relative(root, sample.directory).split(path.sep).join("/");
    const selected = { ...sample.value, files: { include: [`${relativeDirectory}/*.unit.test.js`], exclude: [] },
      expectedFiles: [...sample.value.expectedFiles, `${relativeDirectory}/second.unit.test.js`], fingerprintRoots: [relativeDirectory] };
    const reports = [];
    for (const shard of ["1/2", "2/2"]) reports.push(await runTestSuite({ root, suite: selected, variant: { id: "default", shard } }));
    assert.ok(reports.every((report) => report.inputsUnchanged), JSON.stringify(reports.map(({ errors }) => errors)));
    assert.ok(reports.every((report) => report.execution.result === "passed"));
    assert.deepEqual([...new Set(reports.flatMap((report) => report.discovery.selectedFiles))].sort(), selected.expectedFiles.sort());
    for (const report of reports) {
      assert.ok(report.observedFingerprint?.inputs);
      const paths = report.observedFingerprint.inputs.map((input) => input.path);
      assert.equal(paths.length, new Set(paths).size);
    }
  } finally {
    await sample.cleanup();
  }
});
