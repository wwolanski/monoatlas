import { describe, expect, it } from "vitest";

import { clientTestRules } from "#src/features/rules/domain/registry/tests/client-testing.js";
import { testingSystemMessages } from "#src/features/rules/domain/registry/tests/testing-system.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";
import { getRuleGuide, getRuleInspection } from "@monoatlas/analyzer/architecture";

describe("atomic client testing registry rules", () => {
  it.each([
    ["testsOutsideSource", "TEST-005", "TEST", "file-presence", "client-test-layout"],
    ["requiredTestFiles", "TEST-007", "TEST", "file-presence", "client-test-required-files"],
    ["exactRunnerCoverageVersion", "DEPS-014", "DEPS", "package-manifest", "client-test-tooling"],
  ] as const)("declares %s as a fixed native requirement", (name, code, family, subject, executor) => {
    expect(clientTestRules[name]).toMatchObject({ family, subject });
    expectRegistryRule(clientTestRules[name], {
      code, provider: "monoatlas", certainty: "deterministic", defaultSeverity: "error",
      executors: [{ provider: "monoatlas", integration: "native", rule: executor, file: "src/features/analysis/infrastructure/checks/client-testing.js" },
        ...(code === "TEST-005" ? [{ provider: "monoatlas", integration: "native", rule: "testing-system", file: "src/features/testing/infrastructure/repository/testing-system.js" }] : [])],
    });
  });

  it("declares the shared owner mirror rule with both static checkers", () => {
    expectRegistryRule(testingSystemMessages.mirroredTestDirectories, {
      code: "TEST-008", provider: "monoatlas", certainty: "deterministic", defaultSeverity: "error",
      executors: [
        { provider: "monoatlas", integration: "native", rule: "testing-system", file: "src/features/testing/infrastructure/repository/testing-system.js" },
        { provider: "monoatlas", integration: "native", rule: "client-test-layout", file: "src/features/analysis/infrastructure/checks/client-testing.js" },
      ],
    });
  });
});

it("advertises only the owner profiles served by the native architecture and testing checks", () => {
  const guide = new Map(getRuleGuide().map(({ code, possibleWorkspaces }) => [code, possibleWorkspaces]));
  for (const id of ["TEST-002", "TEST-005", "TEST-007", "TEST-008", "QUALITY-001", "PLACEMENT-003",
    "STRUCTURE-001", "STRUCTURE-003", "STRUCTURE-004", "STRUCTURE-006", "STRUCTURE-007",
    "DEPS-008", "DEPS-009", "DEPS-010", "DEPS-011", "DEPS-012", "DEPS-014"]) {
    expect(guide.get(id), id).toEqual(["client", "server", "package"]);
    expect(getRuleInspection(id).rule.executors, id).toContainEqual(expect.objectContaining({ integration: "native" }));
  }
  expect(guide.get("STRUCTURE-005")).toEqual(["client", "server"]);
  expect(guide.get("DEPS-013")).toEqual(["client", "package"]);
});
