import { describe, expect, it } from "vitest";

import { normalizeTestingReport } from "@web/features/test-system/ui/model/testing-report.js";

describe("normalizeTestingReport", () => {
  it("projects suite ownership, scope and gaps from an inspection without reporting execution", () => {
    const report = normalizeTestingReport({
      apiVersion: "monoatlas.testing-inspection/v1",
      status: "ready",
      suites: [{ suiteId: "checkout", owner: "application:client", level: "e2e", runner: "playwright",
        expectedLocation: "apps/client/tests/e2e", participants: [{ owner: "application:server", kind: "mock" }],
        unassigned: 1, discovery: { undiscovered: 2 } }],
      capabilities: { imports: { status: "unavailable" } },
      limitations: ["Runner discovery has not been requested."],
    });

    expect(report.kind).toBe("inspection");
    expect(report.passed).toBe(false);
    expect(report.freshness).toBe("not-run");
    expect(report.suites[0]).toMatchObject({ owner: "application:client", level: "e2e", runner: "playwright",
      expectedLocation: "apps/client/tests/e2e", undiscovered: 2, unassigned: 1 });
    expect(report.suites[0].participants).toEqual([{ owner: "application:server", kind: "mock" }]);
    expect(report.capabilities).toEqual([{ name: "imports", status: "unavailable" }]);
  });

  it("does not label a passed but untrusted or stale report as passed", () => {
    const report = normalizeTestingReport({ apiVersion: "monoatlas.test-gate/v1", status: "passed", passed: true,
      freshness: { status: "stale" }, trust: { status: "unverified" }, fingerprint: { sha256: "abc" }, suites: [] });
    expect(report.status).toBe("passed");
    expect(report.passed).toBe(false);
  });

  it("keeps a passed claim unverified when its report is supplied as a local upload", () => {
    const report = normalizeTestingReport({ apiVersion: "monoatlas.test-gate/v1", status: "passed", passed: true,
      freshness: { status: "fresh" }, trust: { status: "trusted" }, fingerprint: { sha256: "abc" }, suites: [] });
    expect(report.reportedPassed).toBe(true);
    expect(report.passed).toBe(false);
  });

  it("rejects raw runner data and unknown projections", () => {
    expect(() => normalizeTestingReport({ apiVersion: "monoatlas.test-run/v1", status: "passed" })).toThrow("MonoAtlas testing");
  });

  it("projects discovery paths without turning a successful discovery into test success", () => {
    const report = normalizeTestingReport({ apiVersion: "monoatlas.test-discovery/v1", status: "discovered",
      suiteId: "orders-unit", variantId: "node", selectedFiles: ["tests/orders.unit.test.js"], runs: [] });
    expect(report).toMatchObject({ kind: "discovery", status: "discovered", suiteId: "orders-unit", variantId: "node",
      selectedFiles: ["tests/orders.unit.test.js"], passed: false, reportedPassed: false });
  });

  it("shows evidence import and failed operation envelopes as unverified, non-passing reports", () => {
    const imported = normalizeTestingReport({ apiVersion: "monoatlas.test-import/v1", status: "recorded",
      evidencePath: ".monoatlas/evidence/run.json", exitCode: 0 });
    const failed = normalizeTestingReport({ apiVersion: "monoatlas.test-operation/v1", command: "tests", operation: "run",
      status: "configuration-error", ok: false, errors: [{ stage: "configuration", code: "missing-config", message: "Config is incomplete." }] });
    expect(imported).toMatchObject({ kind: "import", status: "recorded", evidencePath: ".monoatlas/evidence/run.json", passed: false });
    expect(failed).toMatchObject({ kind: "operation", operation: "run", status: "configuration-error", passed: false,
      errors: [{ stage: "configuration", code: "missing-config", message: "Config is incomplete." }] });
  });

  it("caps large report projections and marks omitted detail", () => {
    const report = normalizeTestingReport({ apiVersion: "monoatlas.test-discovery/v1", status: "discovered",
      selectedFiles: Array.from({ length: 501 }, (_, index) => `tests/${index}.test.js`) });
    expect(report.selectedFiles).toHaveLength(500);
    expect(report.truncated).toBe(true);
    expect(report.passed).toBe(false);
  });

  it("projects declared system suites from inspection without inventing discovery or requirement counts", () => {
    const report = normalizeTestingReport({ apiVersion: "monoatlas.testing-inspection/v1", status: "observed",
      system: { suites: [{ id: "unit", owner: "package:money", kind: "unit", runner: "node-test", cwd: "packages/money",
        files: { include: ["tests/src/**/*.unit.test.js"] }, participants: [] }],
        requirements: [{ id: "MONEY-ROUNDING", owner: "package:money", critical: true }] } });
    expect(report.passed).toBe(false);
    expect(report.suites[0]).toMatchObject({ suiteId: "unit", owner: "package:money", level: "unit", runner: "node-test",
      expectedLocation: "tests/src/**/*.unit.test.js", cases: null, status: "not-run" });
    expect(report.requirements[0]).toMatchObject({ id: "MONEY-ROUNDING", status: "not-assessed", linkedTests: null, activeTests: null });
  });

  it("projects v3 execution plans, budget previews and actionable inspection findings", () => {
    const report = normalizeTestingReport({ apiVersion: "monoatlas.testing-inspection/v1", status: "observed",
      suitePlans: [{ suiteId: "orders-unit", owner: "package:orders", runner: "vitest", environment: "project",
        executionPolicy: { environmentProof: "project", maxWorkers: 1, maxConcurrency: null, budget: null },
        budgetPreview: { status: "uncalibrated", recommendedWorkers: 1, reason: "No resource sample is recorded." },
        variants: [{ id: "node" }], gates: ["generated-primary"], repairCommands: ["matlas tests run --suite orders-unit"],
        prerequisites: ["vitest 4.x"], missingEvidence: ["environment reporter result"], slowestModules: [{ file: "orders.test.ts", durationMs: 1200 }] }],
      findings: [{ ruleId: "TEST-050", status: "missing-evidence", message: "No project environment proof was recorded.",
        location: { file: "apps/orders/tests/orders.test.ts" }, scope: { suite: "orders-unit", variant: "node" },
        expected: "project environment proof", observed: "none", cause: "The reporter did not provide environment data.",
        repair: "Run the suite with the MonoAtlas reporter.", verification: "matlas tests verify --gate generated-primary" }] });

    expect(report.suitePlans[0]).toMatchObject({ suiteId: "orders-unit", environment: "project",
      executionPolicy: { maxWorkers: 1, budget: null }, budgetPreview: { status: "uncalibrated" },
      gates: ["generated-primary"], missingEvidence: ["environment reporter result"] });
    expect(report.findings[0]).toMatchObject({ location: "apps/orders/tests/orders.test.ts",
      expected: "project environment proof", observed: "none", repair: "Run the suite with the MonoAtlas reporter.",
      verification: "matlas tests verify --gate generated-primary" });
    expect(report.passed).toBe(false);
  });

  it("projects per-variant shard attempts, coverage rows, requirement links and static findings from a gate report", () => {
    const hash = "f".repeat(64);
    const report = normalizeTestingReport({
      apiVersion: "monoatlas.test-gate/v1",
      status: "insufficient",
      passed: false,
      gateId: "required-tests",
      freshness: { status: "current" },
      provenance: { trust: "local" },
      suites: [{ id: "browser-e2e", suiteId: "browser-e2e", owner: "application:storefront", kind: "e2e",
        runner: "playwright", variantId: "chromium", status: "passed", passed: true, observedCases: 4,
        expectedLocation: "apps/storefront/tests/e2e", fingerprint: hash, reasons: [],
        participants: [{ owner: "application:api", kind: "mock" }] }],
      runs: [
        { apiVersion: "monoatlas.test-run/v1", runId: "run-a", scope: { suiteId: "browser-e2e", variantId: "chromium", shard: "1/2" },
          execution: { status: "completed" }, fingerprint: { algorithm: "sha256", value: hash }, inputsUnchanged: true,
          discovery: { level: "dynamic", expectedFiles: ["tests/a.e2e.test.js", "tests/missing.e2e.test.js"],
            selectedFiles: ["tests/a.e2e.test.js"], cases: [{ id: "case-a", file: "tests/a.e2e.test.js" }] },
          attempts: [
            { caseId: "case-a", attempt: 1, status: "passed", file: "tests/a.e2e.test.js" },
            { caseId: "case-b", attempt: 1, status: "skipped", file: "tests/a.e2e.test.js" },
            { caseId: "case-c", attempt: 1, status: "failed", file: "tests/a.e2e.test.js" },
            { caseId: "case-c", attempt: 2, status: "passed", file: "tests/a.e2e.test.js" },
          ] },
        { apiVersion: "monoatlas.test-run/v1", runId: "run-b", scope: { suiteId: "browser-e2e", variantId: "chromium", shard: "2/2" },
          execution: { status: "completed" }, fingerprint: { algorithm: "sha256", value: hash }, inputsUnchanged: true,
          attempts: [{ caseId: "case-d", attempt: 1, status: "passed", file: "tests/a.e2e.test.js" }] },
      ],
      coverage: [
        { owner: "application:storefront", suiteId: "browser-e2e", variantId: "chromium", status: "observed", passed: true,
          metrics: { lines: 100, branches: 75 }, missing: [] },
        { owner: "package:checkout", suiteId: "checkout-unit", variantId: "node", status: "insufficient", passed: false,
          metrics: { lines: 61 }, missing: ["packages/checkout/src/total.js"] },
      ],
      requirements: { status: "insufficient", requirements: [{ id: "ORDERS-CHECKOUT", passed: false,
        linkedTests: ["tests/a.e2e.test.js"], activeTests: ["tests/a.e2e.test.js"], reviewed: false,
        reviewRequired: true, reviewStatus: "unreviewed" }] },
      findings: [],
      static: { findings: [{ ruleId: "TEST-099", status: "violation", message: "Static test fact was not met." }],
        capabilities: { pythonAst: { status: "unavailable" }, execution: "not-run" } },
    });

    expect(report.passed).toBe(false);
    expect(report.freshness).toBe("current (reported)");
    expect(report.trust).toBe("unverified upload (report says local)");
    expect(report.suites.map(({ key }) => key)).toEqual(["browser-e2e:chromium:1/2", "browser-e2e:chromium:2/2"]);
    expect(report.suites[0]).toMatchObject({ cases: 3, skipped: 1, flaky: 1, unassigned: null, undiscovered: null,
      freshness: "current (reported)", fingerprint: hash });
    expect(report.suites[1]).toMatchObject({ cases: 1, skipped: 0, flaky: 0, undiscovered: null });
    expect(report.suites[0].participants).toEqual([{ owner: "application:api", kind: "mock" }]);
    expect(report.coverage).toHaveLength(2);
    expect(report.coverage.map(({ metrics }) => metrics.lines)).toEqual([100, 61]);
    expect(report.requirements[0]).toMatchObject({ id: "ORDERS-CHECKOUT", linkedTests: 1, activeTests: 1, reviewed: false });
    expect(report.capabilities).toEqual([{ name: "pythonAst", status: "unavailable" }, { name: "execution", status: "not-run" }]);
    expect(report.findings[0]).toMatchObject({ ruleId: "TEST-099", status: "violation", message: "Static test fact was not met." });
  });

  it("uses the selected-file union across shards when reporting undiscovered variant files", () => {
    const hash = "a".repeat(64);
    const reportFor = (secondShardSelected: string[]) => normalizeTestingReport({
      apiVersion: "monoatlas.test-gate/v1",
      status: "insufficient",
      passed: false,
      suites: [{ suiteId: "orders-unit", variantId: "node", status: "passed", fingerprint: hash, reasons: [] }],
      runs: [
        { runId: "run-a", scope: { suiteId: "orders-unit", variantId: "node", shard: "1/2" },
          execution: { status: "completed" }, fingerprint: { value: hash }, inputsUnchanged: true,
          discovery: { level: "dynamic", expectedFiles: ["tests/a.unit.test.js", "tests/b.unit.test.js"],
            selectedFiles: ["tests/a.unit.test.js"] },
          attempts: [{ caseId: "case-a", attempt: 1, status: "passed", file: "tests/a.unit.test.js" }] },
        { runId: "run-b", scope: { suiteId: "orders-unit", variantId: "node", shard: "2/2" },
          execution: { status: "completed" }, fingerprint: { value: hash }, inputsUnchanged: true,
          discovery: { level: "dynamic", expectedFiles: ["tests/a.unit.test.js", "tests/b.unit.test.js"],
            selectedFiles: secondShardSelected },
          attempts: [{ caseId: "case-b", attempt: 1, status: "passed", file: "tests/b.unit.test.js" }] },
      ],
    });

    const allFilesSelected = reportFor(["tests/b.unit.test.js"]);
    expect(allFilesSelected.suites.map(({ undiscovered }) => undiscovered)).toEqual([0, 0]);
    expect(allFilesSelected.suites.map(({ cases }) => cases)).toEqual([1, 1]);
    expect(allFilesSelected.suites.map(({ reasons }) => reasons)).toEqual([[], []]);

    const secondFileOmitted = reportFor([]);
    expect(secondFileOmitted.suites.map(({ undiscovered }) => undiscovered)).toEqual([1, 1]);
    expect(secondFileOmitted.suites.map(({ reasons }) => reasons)).toEqual([
      ["missing-discovered-file:tests/b.unit.test.js"], ["missing-discovered-file:tests/b.unit.test.js"],
    ]);
  });
});
