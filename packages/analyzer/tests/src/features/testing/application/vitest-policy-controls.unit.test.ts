/**
 * @scenario-id vitest-policy-controls
 * @targets package:analyzer#responsibility:src/features/testing/application
 * @scenario Runtime Vitest findings use registry defaults and explicit rule controls.
 * @flow Project per-suite findings → apply default and configured severity → ignore path exceptions for runtime evidence.
 * @expect Warning defaults, error overrides, and disables affect gate handling without path-based exemptions.
 */
import { describe, expect, it } from "vitest";

import type { TestingSystemModel } from "#src/features/architecture/index.js";
import { projectTestingEvidenceFindings } from "#src/features/testing/application/finding-controls.js";
import { testingOwner, testingSuite } from "#tests/support/testing-system.js";

const owner = testingOwner({ owner: "application:client", ownerKind: "application" });
const suite = testingSuite({ id: "client-vitest", owner: owner.owner, runner: "vitest", runnerVersion: "5.1.2",
  config: ".monoatlas/vitest.config.ts" });
const system: TestingSystemModel = { apiVersion: "monoatlas.testing-system/v2", convention: "owner-mirror/v1",
  vitestPolicy: { scope: "all-managed-vitest", execution: { pool: "forks", isolate: true, fileParallelism: true, sequenceConcurrent: false },
    nestedAnalysis: { matlasCheckMaxWorkers: 2 } }, owners: [owner], suites: [suite], gates: [], requirements: [], quarantine: [], deviations: [] };
const findings = ["TEST-046", "TEST-047", "TEST-048", "TEST-049"].map((ruleId) => ({ ruleId, suiteId: suite.id, owner: suite.owner,
  status: "violation", passed: false }));

const projected = (rules: object = {}) => projectTestingEvidenceFindings({ findings, system, rules }).findings;

describe("Vitest execution policy controls", () => {
  it("uses each registered rule default severity", () => {
    const result = projected();
    expect(result.find(({ ruleId }) => ruleId === "TEST-047")?.severity).toBe("warning");
    expect(result.filter(({ ruleId }) => ruleId !== "TEST-047").every(({ severity }) => severity === "error")).toBe(true);
  });

  it("allows explicit warning-to-error and error-to-warning severity overrides", () => {
    const result = projected({
      "TEST-047": { severity: "error" },
      "TEST-048": { severity: "warning" },
    });
    expect(result.find(({ ruleId }) => ruleId === "TEST-047")?.severity).toBe("error");
    expect(result.find(({ ruleId }) => ruleId === "TEST-048")?.severity).toBe("warning");
  });

  it("does not apply path exceptions to runtime profiles and still honors disabled controls", () => {
    const result = projected({
      "TEST-046": { exceptions: [".monoatlas/**"] },
      "TEST-047": { enabled: false },
    });
    expect(result.find(({ ruleId }) => ruleId === "TEST-046")).toMatchObject({ enabled: true, excepted: false });
    expect(result.find(({ ruleId }) => ruleId === "TEST-047")?.enabled).toBe(false);
  });
});
