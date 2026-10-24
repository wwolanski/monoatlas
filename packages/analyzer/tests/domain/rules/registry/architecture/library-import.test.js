import { describe, it } from "vitest";

import { libraryImport } from "@/domain/rules/registry/architecture/library-import.js";
import { expectRegistryRule } from "@tests/support/registry-rule.js";

describe("ARCH-027 TanStack Query imports", () => {
  it("publishes deterministic architecture-boundary metadata", () => {
    expectRegistryRule(libraryImport, {
      code: "ARCH-027",
      provider: "repoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "repoatlas",
          integration: "custom-eslint-rule",
          rule: "local/library-boundaries",
          file: "src/infrastructure/eslint/rules/architecture/library-boundaries.js",
        },
      ],
    });
  });
});
