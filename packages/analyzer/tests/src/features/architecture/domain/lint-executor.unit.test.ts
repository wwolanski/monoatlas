import { describe, expect, it } from "vitest";

import { lintToolForRuleExecutor } from "#src/features/architecture/domain/lint-executor.js";
import { getControlCoverage } from "#src/features/inspection/domain/control-coverage.js";
import { EXECUTOR_INTEGRATIONS } from "#src/features/rules/domain/registry/define-message.js";

const lintIntegrations = ["core-rule", "eslint-plugin", "custom-eslint-rule"];

function projectCoverage(commandProvider: string) {
  const executor = { provider: "typescript-eslint", integration: "eslint-plugin", rule: "@typescript-eslint/rule" };
  const result = getControlCoverage({
    rules: ["CUSTOM-001"],
    definitions: [{ code: "CUSTOM-001", defaultSeverity: "error", certainty: "deterministic", executors: [executor] }],
    availableExecutors: [executor],
    execution: {
      apiVersion: "monoatlas.execution/v1",
      records: [{
        executor: { provider: commandProvider, integration: "command", rule: commandProvider },
        status: "failed",
        scope: { kind: "repository", paths: [], coverage: "unknown", description: "The command failed." },
      }],
    },
  });
  return result.rules[0].executors[0];
}

describe("lint executor host mapping", () => {
  it("maps only accepted lint rule integrations to their command tool", () => {
    for (const integration of lintIntegrations) {
      expect(EXECUTOR_INTEGRATIONS).toContain(integration);
      expect(lintToolForRuleExecutor({ integration })).toBe("eslint");
    }

    for (const integration of EXECUTOR_INTEGRATIONS.filter((value) => !lintIntegrations.includes(value))) {
      expect(lintToolForRuleExecutor({ integration })).toBeNull();
    }
  });

  it("does not attribute an unrelated command failure to a lint rule", () => {
    expect(projectCoverage("oxlint")).toMatchObject({ status: "unknown", evidence: [] });
  });

  it("attributes a failed host command to its lint rule executor", () => {
    expect(projectCoverage("eslint")).toMatchObject({ status: "failed", evidence: [{ status: "failed" }] });
  });
});
