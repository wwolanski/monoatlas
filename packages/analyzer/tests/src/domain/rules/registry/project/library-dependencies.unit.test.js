import { describe, it } from "vitest";

import { libraryDependencyRules } from "#src/domain/rules/registry/project/library-dependencies.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("atomic library dependency registry rules", () => {
  it.each([
    ["requiredDeclaration", "DEPS-008", "package-manifest"],
    ["supportedInstalledVersion", "DEPS-009", "package-manifest"],
    ["supportedDeclarationRange", "DEPS-010", "package-manifest"],
    ["installedWithinDeclaredRange", "DEPS-011", "package-manifest"],
    ["installedPackageResolvable", "DEPS-012", "package-manifest"],
  ])("declares %s as a deterministic native check", (name, code, subject) => {
    const rule = libraryDependencyRules[name];
    expectRegistryRule(rule, {
      code, family: "DEPS", subject, provider: "repoatlas", certainty: "deterministic", defaultSeverity: "error",
      executors: [
        { provider: "repoatlas", integration: "native", rule: "library-dependencies", file: "src/infrastructure/repository/checks/library-dependencies.js" },
        { provider: "repoatlas", integration: "native", rule: "react-platform", file: "src/infrastructure/repository/checks/react-platform.js" },
        { provider: "repoatlas", integration: "native", rule: "client-test-tooling", file: "src/infrastructure/repository/checks/client-testing.js" },
      ],
    });
  });
});
