import { describe, it } from "vitest";

import { unlistedDependencies } from "#src/domain/rules/registry/project/unlisted-dependencies.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("DEPS-003 unlistedDependencies", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(unlistedDependencies, {
      code: "DEPS-003",
      provider: null,
      certainty: "static-approximation",
      defaultSeverity: "error",
      executors: [
        {
          provider: "knip",
          integration: "cli",
          rule: "unlisted",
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

