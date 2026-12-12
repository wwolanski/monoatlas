import { describe, expect, it } from "vitest";

import { testsMessages } from "#src/features/rules/domain/registry/tests/index.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("TEST-001 crossModulePrivateImport", () => {
  const crossModulePrivateImport = testsMessages.crossModulePrivateImport;

  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(crossModulePrivateImport, {
      code: "TEST-001",
      provider: "monoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "monoatlas",
          integration: "custom-eslint-rule",
          rule: "local/test-module-boundary",
          file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/tests/test-module-boundary.js",
        },
        {
          provider: "monoatlas",
          integration: "native",
          rule: "testing-system",
          file: "src/features/testing/infrastructure/adapters/out/repository/testing-system.js",
        },
        {
          provider: "monoatlas",
          integration: "native",
          rule: "server-architecture",
          file: "src/features/analysis/composition/workspace-server-analysis.js",
        },
      ],
    });
    expect(crossModulePrivateImport.capability).toBe(
      "tests.boundaries.owned-module-only",
    );
    expect(crossModulePrivateImport.fix).toContain(
      "Do not publish the private symbol merely to satisfy this rule",
    );
    expect(crossModulePrivateImport.fix).toContain(
      "do not change the public API as a lint fix",
    );
  });

  it("declares the test ownership inputs", () => {
    expect(
      crossModulePrivateImport.configuration.inputs.map(({ path }) => path),
    ).toEqual([
      "testingSystem",
      "paths.features",
      "testing.roots",
      "testing.externalPatterns",
      "rules.BOUNDARY-007.options.entrypoints",
    ]);
  });
});
