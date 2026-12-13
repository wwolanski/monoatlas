import { describe, it } from "vitest";

import { forbiddenPackageDependency } from "#src/features/rules/domain/registry/architecture/forbidden-package-dependency.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("BOUNDARY-018 forbiddenPackageDependency", () => {
  it("keeps the registry and executor contract", () => {
    expectRegistryRule(forbiddenPackageDependency, {
      code: "BOUNDARY-018",
      provider: "monoatlas",
      certainty: "static-approximation",
      defaultSeverity: "error",
      executors: [
        { provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/allowed-package-dependencies", file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/package-boundaries.js" },
        { provider: "monoatlas", integration: "native", rule: "workspace-graph", file: "src/features/analysis/infrastructure/adapters/out/checks/workspace-graph.js" },
      ],
    });
  });
});
