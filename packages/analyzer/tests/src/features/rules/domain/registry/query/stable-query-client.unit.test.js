import { describe, expect, it } from "vitest";

import { stableQueryClient } from "#src/features/rules/domain/registry/query/stable-query-client.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("QUERY-003 stable QueryClient lifetime", () => {
  it("maps to the official rule and guides stable ownership across independent scopes", () => {
    expectRegistryRule(stableQueryClient, {
      code: "QUERY-003",
      provider: "@tanstack/eslint-plugin-query",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [{
        provider: "@tanstack/eslint-plugin-query",
        integration: "eslint-plugin",
        rule: "@tanstack/query/stable-query-client",
        file: "src/features/analysis/infrastructure/adapters/out/eslint/query-eslint-config.js",
      }],
    });
    expect(stableQueryClient.fix).toMatch(/owning application QueryClient once with React\.useState/);
    expect(stableQueryClient.fix).toMatch(/separate clients for independent application or request scopes/);
  });
});
