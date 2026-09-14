import { describe, it } from "vitest";

import { crossModuleDeepImport } from "@/registry/architecture/cross-module-deep-import.js";
import { expectRegistryRule } from "@tests/support/registry-rule.js";

describe("ARCH-007 crossModuleDeepImport", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(crossModuleDeepImport, {
      code: "ARCH-007",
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

