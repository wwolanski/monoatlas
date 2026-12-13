import { describe, it } from "vitest";

import { circularDependencies } from "#src/features/rules/domain/registry/project/circular-dependencies.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("DEPS-005 circularDependencies", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(circularDependencies, {
      code: "DEPS-005",
      provider: "knip",
      certainty: "static-approximation",
      defaultSeverity: "warning",
      executors: [
        {
          provider: "monoatlas",
          integration: "native",
          rule: "server-architecture",
          file: "src/features/analysis/composition/workspace-server-analysis.js",
        },
        {
          provider: "knip",
          integration: "cli",
          rule: "cycles",
        },
        {
          provider: "monoatlas",
          integration: "native",
          rule: "workspace-graph",
          file: "src/features/analysis/infrastructure/adapters/out/checks/workspace-graph.js",
        },
      ],
    });
  });
});

