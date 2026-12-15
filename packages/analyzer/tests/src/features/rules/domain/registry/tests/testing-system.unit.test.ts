import { describe, expect, it } from "vitest";

import { evaluateTestingFacts, evaluateTestingSystemFile } from "#src/features/architecture/domain/testing-system.js";
import type { TestingFileFacts, TestingHeaderFacts, TestingSystemModel } from "#src/features/architecture/domain/testing-system.types.js";
import { inspectRule } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import { assertRuleContext } from "#src/features/rules/domain/registry/rule-contract.js";
import { testingSystemMessages } from "#src/features/rules/domain/registry/tests/testing-system.js";


const system: TestingSystemModel = {
  apiVersion: "monoatlas.testing-system/v1",
  convention: "owner-mirror/v1",
  owners: [{ owner: "application:client", root: "apps/client", sourceRoots: ["apps/client/src"], management: "managed",
    testRoot: "apps/client/tests", ownerKind: "application", units: ["orders"], reason: null, unitPaths: {} }],
  suites: [], gates: [], requirements: [], quarantine: [], deviations: [],
};

const testFile = (declared: Record<string, boolean>, targetRefs: NonNullable<TestingHeaderFacts["targetRefs"]> = [{ owner: "application:client" }]): TestingFileFacts => ({
  path: "apps/client/tests/integration/orders.integration.test.ts",
  role: "test",
  executable: true,
  language: "typescript",
  owner: "application:client",
  level: "integration",
  targets: [{ owner: "application:client" }],
  scenario: { facts: {
    headerCount: 1,
    syntaxValid: true,
    positionValid: true,
    scenarioId: "orders-checkout",
    declared: { scenarioId: true, targets: true, scenario: true, flow: true, expectation: true, ...declared },
    targetRefs,
    requirementRefs: [],
  } },
});

describe("testing system registry requirements", () => {
  it("requires a complete resolved context while keeping an unresolved declaration explicit", () => {
    const schema = testingSystemMessages.scenarioFlowDeclared.parametersSchema;
    expect(() => assertRuleContext(schema, {})).not.toThrow();
    expect(() => assertRuleContext(schema, { owner: "application:client" })).toThrow("context does not match any allowed context type");
    expect(() => assertRuleContext(schema, { owner: "application:client", sourceRoots: ["apps/client/src"],
      testRoot: "apps/client/tests", suiteIds: ["orders"], requirementIds: [] })).not.toThrow();

    const sourceRootSchema = testingSystemMessages.testingSourceRootExists.parametersSchema;
    expect(() => assertRuleContext(sourceRootSchema, {})).not.toThrow();
    expect(() => assertRuleContext(sourceRootSchema, { owner: "application:client", path: "apps/client/src" })).toThrow("context does not match any allowed context type");
    expect(() => assertRuleContext(sourceRootSchema, { owner: "application:client", path: "apps/client/src",
      expectedKind: "directory", variant: "linux", actualKind: "missing" })).not.toThrow();
    expect(testingSystemMessages.testingSourceRootExists).toMatchObject({
      code: "TEST-037", capability: "tests.structure", certainty: "deterministic", defaultSeverity: "error",
      executors: [{ provider: "monoatlas", integration: "native", rule: "testing-system",
        file: "src/features/testing/infrastructure/repository/testing-system.js" }],
    });
  });

  it("evaluates declared source roots independently from file test findings", () => {
    const report = evaluateTestingFacts(system, { sourceRoots: [{ owner: "application:client", path: "apps/client/src",
      variant: "linux", expectedKind: "directory", actualKind: "missing", status: "absent", generated: false }] });
    expect(report.findings.find(({ ruleId }) => ruleId === "TEST-037")).toMatchObject({
      ruleId: "TEST-037", status: "violation", file: "apps/client/src", expected: "directory in variant linux", observed: "missing",
    });
  });
  it("requires an observed existing production responsibility for a scoped target", () => {
    const file = testFile({}, [{ owner: "application:client", responsibility: "src/orders", resolution: "present" }]);

    expect(evaluateTestingSystemFile(system, file).find(({ ruleId }) => ruleId === "TEST-022")?.status).toBe("passed");
  });

  it("rejects a responsibility that inventory confirms is absent", () => {
    const file = testFile({}, [{ owner: "application:client", responsibility: "src/ghost", resolution: "absent" }]);

    expect(evaluateTestingSystemFile(system, file).find(({ ruleId }) => ruleId === "TEST-022")?.status).toBe("violation");
  });

  it("does not pass a scoped target when responsibility inventory is unavailable", () => {
    const file = testFile({}, [{ owner: "application:client", responsibility: "src/ghost" }]);

    expect(evaluateTestingSystemFile(system, file).find(({ ruleId }) => ruleId === "TEST-022")?.status).toBe("unknown");
  });

  it("keeps flow and expectation as independent obligations with independent metadata", () => {
    const findings = evaluateTestingSystemFile(system, testFile({ flow: false, expectation: false }));
    const flow = findings.find(({ ruleId }) => ruleId === "TEST-020");
    const expectation = findings.find(({ ruleId }) => ruleId === "TEST-021");

    expect(flow?.status).toBe("violation");
    expect(expectation?.status).toBe("violation");
    expect(testingSystemMessages.scenarioFlowDeclared.code).toBe("TEST-020");
    expect(testingSystemMessages.scenarioExpectationDeclared.code).toBe("TEST-021");
    expect(testingSystemMessages.scenarioFlowDeclared.summary).not.toBe(testingSystemMessages.scenarioExpectationDeclared.summary);
  });

  it("preserves the controls and evidence status for each obligation separately", () => {
    const file = testFile({ flow: false, expectation: false });
    const report = evaluateTestingFacts(system, { files: [file], controls: {
      "TEST-020": { enabled: false, severity: "warning" },
      "TEST-021": { enabled: true, severity: "warning" },
    } });
    const flow = report.findings.find(({ ruleId }) => ruleId === "TEST-020");
    const expectation = report.findings.find(({ ruleId }) => ruleId === "TEST-021");

    expect(flow).toMatchObject({ status: "violation", enabled: false, severity: "warning" });
    expect(expectation).toMatchObject({ status: "violation", enabled: true, severity: "warning" });
  });

  it("registers the v3 isolation and execution requirements as separate inspectable contracts", () => {
    const expected = [
      ["TEST-050", "error", "external-effect", "static-approximation", "testing-static-policy"],
      ["TEST-051", "error", "external-effect", "static-approximation", "testing-static-policy"],
      ["TEST-052", "error", "external-effect", "static-approximation", "testing-static-policy"],
      ["TEST-053", "error", "project", "deterministic", "test-evidence"],
      ["TEST-054", "error", "project", "deterministic", "test-evidence"],
      ["TEST-055", "error", "project", "deterministic", "test-evidence"],
    ] as const;

    for (const [id, severity, subject, certainty, executor] of expected) {
      const definition = Object.values(testingSystemMessages).find(({ code }) => code === id);
      expect(definition).toMatchObject({
        code: id, defaultSeverity: severity, subject, certainty,
        executors: [{ provider: "monoatlas", integration: "native", rule: executor }],
      });
      expect(definition?.summary).toMatch(/\S/);
      expect(definition?.reason).toMatch(/\S/);
      expect(definition?.fix).toMatch(/\S/);
      expect(definition?.details[0]).toMatch(/\S/);
      expect(inspectRule(lintMessageRegistry, id).rule.id).toBe(id);
    }
  });
});
