import { describe, it } from "vitest";

import { publicInfrastructureExport } from "@/registry/architecture/public-infrastructure-export.js";
import { expectRegistryRule } from "@tests/support/registry-rule.js";

describe("ARCH-008 publicInfrastructureExport", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(publicInfrastructureExport, {
      code: "ARCH-008",
      provider: "eslint-plugin-boundaries",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "eslint-plugin-boundaries",
          integration: "eslint-plugin",
          rule: "boundaries/dependencies",
          file: "src/config/create-config.js",
        },
      ],
    });
  });
});

