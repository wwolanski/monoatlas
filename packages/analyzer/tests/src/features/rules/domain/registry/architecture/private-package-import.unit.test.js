import { describe, it } from "vitest";

import { privatePackageImport } from "#src/features/rules/domain/registry/architecture/private-package-import.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("BOUNDARY-017 privatePackageImport", () => {
  it("keeps the registry and executor contract", () => {
    expectRegistryRule(privatePackageImport, {
      code: "BOUNDARY-017",
      provider: "monoatlas",
      certainty: "static-approximation",
      defaultSeverity: "error",
      executors: [
        { provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/no-private-package-imports", file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/package-boundaries.js" },
        { provider: "monoatlas", integration: "native", rule: "workspace-graph", file: "src/features/analysis/infrastructure/adapters/out/checks/workspace-graph.js" },
      ],
    });
  });
});
