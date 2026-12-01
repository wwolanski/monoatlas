import { describe, it } from "vitest";

import { circularDependencies } from "#src/domain/rules/registry/project/circular-dependencies.js";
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
          provider: "repoatlas",
          integration: "native",
          rule: "server-architecture",
          file: "src/composition/workspace-server-analysis.js",
        },
        {
          provider: "knip",
          integration: "cli",
          rule: "cycles",
        },
        {
          provider: "repoatlas",
          integration: "native",
          rule: "workspace-graph",
          file: "src/infrastructure/repository/checks/workspace-graph.js",
        },
      ],
    });
  });
});

