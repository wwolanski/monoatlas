import { describe, expect, it } from "vitest";

import type { TestingSystemModel } from "#src/features/architecture/index.js";
import { matchesVitestPolicyPath, resolveVitestPolicyRuleApplications } from "#src/features/rules/composition/vitest-policy-rule-applications.js";
import { executorProducer, inspectedElement } from "#src/features/rules/domain/registry/executor-routing.js";
import { validateRuleConfiguration } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

const definitions = Object.values(lintMessageRegistry).flatMap((category) => Object.values(category));
const definition = (code: string) => {
  const found = definitions.find((entry) => entry.code === code);
  if (!found) throw new Error(`Missing registry definition ${code}`);
  return found;
};

const policy = {
  scope: "all-managed-vitest" as const,
  execution: { pool: "forks" as const, isolate: true as const, fileParallelism: true as const, sequenceConcurrent: false as const },
  nestedAnalysis: { matlasCheckMaxWorkers: 1 },
};

function suite(id: string, owner: TestingSystemModel["suites"][number]["owner"], runner: "vitest" | "node-test" | "playwright",
  executionPolicy: TestingSystemModel["suites"][number]["executionPolicy"] = null): TestingSystemModel["suites"][number] {
  return {
    id, owner, kind: "unit", runner, runnerVersion: runner === "vitest" ? "5.1.2" : runner === "playwright" ? "1.64.1" : "24.22.1", bridgeVersion: null,
    executionPolicy,
    cwd: "apps/client", config: null, command: null, retryPolicy: { retries: 0 },
    requiredCapabilities: ["inventory", "discovery", "results"],
    files: { include: ["apps/client/tests/**/*.unit.test.ts"], exclude: ["apps/client/tests/fixtures/**"] },
    timeoutMs: 30_000, environment: "node", participants: [],
    variants: [{ id: "linux", required: true, project: runner === "vitest" ? "client-project" : null, platform: "linux", shards: ["all", "1/2"] }],
    prerequisites: [], coverage: { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] }, ownerRoot: "apps/client",
  };
}

function system(apiVersion: "monoatlas.testing-system/v1" | "monoatlas.testing-system/v2" | "monoatlas.testing-system/v3"): TestingSystemModel {
  const owners: TestingSystemModel["owners"] = [
    { owner: "application:client", sourceRoots: ["apps/client/src"], testRoot: "apps/client/tests", management: "managed", reason: null,
      root: "apps/client", ownerKind: "application", units: [], unitPaths: {} },
    { owner: "application:unmanaged", sourceRoots: ["apps/unmanaged/src"], testRoot: "apps/unmanaged/tests", management: "unmanaged", reason: "No suite is managed yet.",
      root: "apps/unmanaged", ownerKind: "application", units: [], unitPaths: {} },
    { owner: "application:node", sourceRoots: ["apps/node/src"], testRoot: "apps/node/tests", management: "managed", reason: null,
      root: "apps/node", ownerKind: "application", units: [], unitPaths: {} },
    { owner: "application:browser", sourceRoots: ["apps/browser/src"], testRoot: "apps/browser/tests", management: "managed", reason: null,
      root: "apps/browser", ownerKind: "application", units: [], unitPaths: {} },
  ];
  return {
    apiVersion, convention: "owner-mirror/v1",
    ...(apiVersion === "monoatlas.testing-system/v2" || apiVersion === "monoatlas.testing-system/v3" ? { vitestPolicy: policy } : {}),
    owners,
    suites: [suite("client-unit", "application:client", "vitest", apiVersion === "monoatlas.testing-system/v3" ? {
      environmentProof: "project", maxWorkers: 2, maxConcurrency: 3, budget: null,
    } : null), suite("unmanaged-unit", "application:unmanaged", "vitest"),
      suite("node-unit", "application:node", "node-test", apiVersion === "monoatlas.testing-system/v3" ? {
        environmentProof: "none", maxWorkers: 2, maxConcurrency: null, budget: null,
      } : null),
      suite("browser-unit", "application:browser", "playwright", apiVersion === "monoatlas.testing-system/v3" ? {
        environmentProof: "none", maxWorkers: 2, maxConcurrency: null, budget: null,
      } : null)],
    gates: [], requirements: [], quarantine: [], deviations: [],
  };
}

describe("Vitest policy rule registry", () => {
  it("registers each requested requirement with its stable severity and Oxlint route", () => {
    const expected = new Map([
      ["VITEST-032", "warning"], ["VITEST-033", "warning"], ["VITEST-034", "warning"], ["VITEST-035", "warning"],
      ["VITEST-036", "warning"], ["VITEST-037", "warning"], ["VITEST-038", "warning"], ["VITEST-039", "warning"],
    ] as const);
    expect([...expected.keys()].filter((code) => definition(code).defaultSeverity !== expected.get(code))).toEqual([]);
    expect(definition("VITEST-016").defaultSeverity).toBe("error");
    expect(definition("VITEST-019").defaultSeverity).toBe("warning");

    const nativeRules = ["VITEST-016", "VITEST-019", ...expected.keys()];
    for (const code of nativeRules) {
      const native = definition(code).executors.filter(({ provider }) => provider === "oxlint");
      expect(native, code).toHaveLength(1);
      expect(native[0]).toMatchObject({ provider: "oxlint", integration: "native", file: "src/features/analysis/infrastructure/eslint/oxlint-vitest-runner.js" });
      expect(inspectedElement(code, native[0]), code).toBe("testSuite");
      expect(executorProducer(code, native[0], "react-client"), code).toBe("testing-static");
    }
    for (const code of expected.keys()) {
      expect(definition(code).executors.some(({ provider }) => provider === "@vitest/eslint-plugin"), code).toBe(false);
    }
    for (const code of ["VITEST-016", "VITEST-019"]) {
      expect(definition(code).executors.some(({ provider }) => provider === "@vitest/eslint-plugin"), code).toBe(true);
    }
  });

  it("routes new TEST requirements to static inspection or runtime evidence", () => {
    for (const code of ["TEST-038", "TEST-039", "TEST-040", "TEST-041", "TEST-044"]) {
      const executor = definition(code).executors[0];
      expect(executor, code).toMatchObject({ provider: "monoatlas", integration: "native", rule: "testing-static-policy",
        file: "src/features/testing/infrastructure/repository/test-execution-policy.js" });
      expect(inspectedElement(code, executor), code).toBe("testSuite");
      expect(executorProducer(code, executor, "react-client"), code).toBe("testing-static");
    }
    expect(definition("TEST-044").defaultSeverity).toBe("warning");
    for (const code of ["TEST-046", "TEST-047", "TEST-048", "TEST-049"]) {
      const executor = definition(code).executors[0];
      expect(executor, code).toMatchObject({ provider: "monoatlas", integration: "native", rule: "test-evidence" });
      expect(inspectedElement(code, executor), code).toBe("testSuite");
      expect(executorProducer(code, executor, "react-client"), code).toBe("testing-static");
    }
    expect(definition("TEST-047").defaultSeverity).toBe("warning");
  });

  it("shares native rule option schemas and defaults with controls", () => {
    expect(definition("VITEST-033").configuration.optionsSchema.properties?.max).toMatchObject({ type: "integer", minimum: 1, default: 3 });
    expect(definition("VITEST-036").configuration.optionsSchema.properties?.allowedFunctionCalls).toMatchObject({ type: "array", default: [] });
    expect(definition("VITEST-038").configuration.optionsSchema.properties?.inlineMaxSize).toMatchObject({ type: "integer", minimum: 0, default: 50 });
    expect(() => validateRuleConfiguration(lintMessageRegistry, {
      "VITEST-033": { enabled: true, severity: "warning", exceptions: [], options: { max: 3 } },
      "VITEST-036": { enabled: true, severity: "warning", exceptions: [], options: { allowedFunctionCalls: [] } },
      "VITEST-038": { enabled: true, severity: "warning", exceptions: [], options: { inlineMaxSize: 50 } },
    })).not.toThrow();
    expect(() => validateRuleConfiguration(lintMessageRegistry, {
      "VITEST-033": { enabled: true, severity: "warning", exceptions: [], options: { max: 0 } },
    })).toThrow("rules.VITEST-033.options.max must be >= 1");
    expect(() => validateRuleConfiguration(lintMessageRegistry, {
      "VITEST-036": { enabled: true, severity: "warning", exceptions: [], options: { allowedFunctionCalls: ["", 2] } },
    })).toThrow("rules.VITEST-036.options.allowedFunctionCalls.0 must NOT have fewer than 1 characters");
    expect(() => validateRuleConfiguration(lintMessageRegistry, {
      "VITEST-038": { enabled: true, severity: "warning", exceptions: [], options: { inlineMaxSize: 50, externalSnapshots: true } },
    })).toThrow("rules.VITEST-038.options must NOT have additional properties (externalSnapshots)");
  });

  it("keeps native Vitest executors and TEST policy on v2 with unchanged owner and suite selectors", () => {
    const v1 = resolveVitestPolicyRuleApplications({ system: system("monoatlas.testing-system/v1") });
    expect(v1.applications).toEqual([]);

    const applications = resolveVitestPolicyRuleApplications({
      system: system("monoatlas.testing-system/v2"),
      rules: { "VITEST-033": { severity: "info", options: { max: 4 } }, "TEST-039": { exceptions: ["apps/client/tests/legacy.test.ts"] },
        "TEST-044": { enabled: false } },
    });
    expect(applications.applications).toHaveLength(19);
    expect(applications.applications.every(({ target }) => target.module === "client-unit")).toBe(true);
    for (const ruleId of ["VITEST-016", "VITEST-019"]) {
      expect(applications.applications.filter((application) => application.ruleId === ruleId)).toHaveLength(1);
      expect(applications.applications.find(({ ruleId: id }) => id === ruleId)).toMatchObject({
        target: { owner: "application:client", module: "client-unit", selector: { runner: ["vitest"] } },
      });
    }
    const target = applications.applications[0].target;
    expect(target).toMatchObject({
      owner: "application:client", module: "client-unit", paths: ["apps/client/tests"], excludedPaths: ["apps/client/tests/fixtures/**"],
      selector: { runner: ["vitest"], suite: ["client-unit"], "files.include": ["apps/client/tests/**/*.unit.test.ts"],
        "files.exclude": ["apps/client/tests/fixtures/**"], variants: ["linux"], projects: ["client-project"], shards: ["1/2", "all"] },
    });
    expect(applications.applications.find(({ ruleId }) => ruleId === "VITEST-033")?.controls).toMatchObject({ severity: "info", options: { max: 4 } });
    expect(applications.applications.find(({ ruleId }) => ruleId === "TEST-039")?.controls.exceptions).toEqual(["apps/client/tests/legacy.test.ts"]);
    expect(applications.applications.find(({ ruleId }) => ruleId === "TEST-044")).toMatchObject({
      parameters: { nestedAnalysis: { matlasCheckMaxWorkers: 1 } }, controls: { enabled: false },
    });
    const typedMock = applications.applications.find(({ ruleId }) => ruleId === "VITEST-037");
    expect(typedMock).toBeDefined();
    expect(matchesVitestPolicyPath(typedMock!, "apps/client/tests/orders.unit.test.ts")).toBe(true);
    expect(matchesVitestPolicyPath(typedMock!, "apps/client/tests/fixtures/example.unit.test.ts")).toBe(false);
    expect(matchesVitestPolicyPath(typedMock!, "apps/client/tests/orders.unit.test.js")).toBe(false);
    expect(matchesVitestPolicyPath(typedMock!, "apps/node/tests/orders.unit.test.ts")).toBe(false);
  });

  it("adds only declared v3 isolation and execution policy applications to managed Vitest suites", () => {
    const v2 = resolveVitestPolicyRuleApplications({ system: system("monoatlas.testing-system/v2") });
    expect(v2.applications.map(({ ruleId }) => ruleId)).not.toContain("VITEST-040");
    for (const id of ["TEST-050", "TEST-051", "TEST-052", "TEST-053", "TEST-054", "TEST-055"]) {
      expect(v2.applications.map(({ ruleId }) => ruleId)).not.toContain(id);
    }

    const v3 = resolveVitestPolicyRuleApplications({ system: system("monoatlas.testing-system/v3") });
    expect(v3.applications).toHaveLength(28);
    for (const id of ["TEST-050", "TEST-051", "TEST-052", "TEST-053", "TEST-054", "TEST-055", "VITEST-040"]) {
      const selected = v3.applications.filter(({ ruleId }) => ruleId === id);
      expect(selected).toHaveLength(id === "TEST-054" ? 3 : 1);
      expect(selected.some(({ target }) => target.owner === "application:client" && target.module === "client-unit")).toBe(true);
    }
    expect(v3.applications.find(({ ruleId }) => ruleId === "TEST-053")?.parameters).toMatchObject({
      owner: "application:client", suiteIds: ["client-unit"],
    });
    const workerEvidence = v3.applications.filter(({ ruleId }) => ruleId === "TEST-054");
    expect(workerEvidence).toHaveLength(3);
    expect(workerEvidence.map(({ target }) => target.selector?.runner?.[0]).sort()).toEqual(["node-test", "playwright", "vitest"]);
  });
});
