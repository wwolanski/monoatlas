import { describe, it } from "vitest";

import { forbiddenPackageDependency } from "#src/domain/rules/registry/architecture/forbidden-package-dependency.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("BOUNDARY-018 forbiddenPackageDependency", () => {
  it("keeps the registry and executor contract", () => {
    expectRegistryRule(forbiddenPackageDependency, {
      code: "BOUNDARY-018",
      provider: "repoatlas",
      certainty: "static-approximation",
      defaultSeverity: "error",
      executors: [
        { provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/allowed-package-dependencies", file: "src/infrastructure/eslint/rules/architecture/package-boundaries.js" },
        { provider: "repoatlas", integration: "native", rule: "workspace-graph", file: "src/infrastructure/repository/checks/workspace-graph.js" },
      ],
    });
  });
});
