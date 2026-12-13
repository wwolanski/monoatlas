import { describe, expect, it } from "vitest";

import { noUnstableDeps } from "#src/features/rules/domain/registry/query/no-unstable-deps.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("QUERY-004 stable hook dependencies", () => {
  it("maps to the official rule and recommends dependencies on the values actually used", () => {
    expectRegistryRule(noUnstableDeps, {
      code: "QUERY-004",
      provider: "@tanstack/eslint-plugin-query",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [{
        provider: "@tanstack/eslint-plugin-query",
        integration: "eslint-plugin",
        rule: "@tanstack/query/no-unstable-deps",
        file: "src/features/analysis/infrastructure/adapters/out/eslint/query-eslint-config.js",
      }],
    });
    expect(noUnstableDeps.fix).toMatch(/destructure the specific result values or methods/i);
    expect(noUnstableDeps.fix).toMatch(/dependency array/i);
  });
});
