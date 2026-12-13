import { describe, expect, it } from "vitest";

import { libraryDependencyRules } from "#src/features/rules/domain/registry/project/library-dependencies.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("atomic library dependency registry rules", () => {
  it.each([
    ["requiredDeclaration", "DEPS-008", "package-manifest"],
    ["supportedInstalledVersion", "DEPS-009", "package-manifest"],
    ["supportedDeclarationRange", "DEPS-010", "package-manifest"],
    ["installedWithinDeclaredRange", "DEPS-011", "package-manifest"],
    ["installedPackageResolvable", "DEPS-012", "package-manifest"],
  ] as const)("declares %s as a deterministic native check", (name, code, subject) => {
    const rule = libraryDependencyRules[name];
    expect(rule).toMatchObject({ family: "DEPS", subject });
    expectRegistryRule(rule, {
      code, provider: "monoatlas", certainty: "deterministic", defaultSeverity: "error",
      executors: [
        { provider: "monoatlas", integration: "native", rule: "library-dependencies", file: "src/features/analysis/infrastructure/adapters/out/checks/library-dependencies.js" },
        { provider: "monoatlas", integration: "native", rule: "react-platform", file: "src/features/analysis/infrastructure/adapters/out/checks/react-platform.js" },
        { provider: "monoatlas", integration: "native", rule: "client-test-tooling", file: "src/features/analysis/infrastructure/adapters/out/checks/client-testing.js" },
      ],
    });
  });
});
