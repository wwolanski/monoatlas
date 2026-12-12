import { describe, expect, it } from "vitest";

import { exhaustiveDeps } from "#src/features/rules/domain/registry/query/exhaustive-deps.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("QUERY-001 exhaustive query dependencies", () => {
  it("maps the public rule to the official plugin and names the cache-key repair", () => {
    expectRegistryRule(exhaustiveDeps, {
      code: "QUERY-001",
      provider: "@tanstack/eslint-plugin-query",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [{
        provider: "@tanstack/eslint-plugin-query",
        integration: "eslint-plugin",
        rule: "@tanstack/query/exhaustive-deps",
        file: "src/features/analysis/infrastructure/adapters/out/eslint/query-eslint-config.js",
      }],
    });
    expect(exhaustiveDeps.fix).toMatch(/add each value read by queryFn to queryKey/i);
    expect(exhaustiveDeps.configuration.providerOptions.exposed).toBe(false);
  });
});
