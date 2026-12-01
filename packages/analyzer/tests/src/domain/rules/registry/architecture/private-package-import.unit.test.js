import { describe, it } from "vitest";

import { privatePackageImport } from "#src/domain/rules/registry/architecture/private-package-import.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("BOUNDARY-017 privatePackageImport", () => {
  it("keeps the registry and executor contract", () => {
    expectRegistryRule(privatePackageImport, {
      code: "BOUNDARY-017",
      provider: "repoatlas",
      certainty: "static-approximation",
      defaultSeverity: "error",
      executors: [
        { provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/no-private-package-imports", file: "src/infrastructure/eslint/rules/architecture/package-boundaries.js" },
        { provider: "repoatlas", integration: "native", rule: "workspace-graph", file: "src/infrastructure/repository/checks/workspace-graph.js" },
      ],
    });
  });
});
