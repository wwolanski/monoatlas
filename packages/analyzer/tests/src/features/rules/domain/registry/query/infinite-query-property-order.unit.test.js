import { describe, expect, it } from "vitest";

import { infiniteQueryPropertyOrder } from "#src/features/rules/domain/registry/query/infinite-query-property-order.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("QUERY-005 infinite query option order", () => {
  it("maps to the official rule and places queryFn before page callbacks", () => {
    expectRegistryRule(infiniteQueryPropertyOrder, {
      code: "QUERY-005",
      provider: "@tanstack/eslint-plugin-query",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [{
        provider: "@tanstack/eslint-plugin-query",
        integration: "eslint-plugin",
        rule: "@tanstack/query/infinite-query-property-order",
        file: "src/features/analysis/infrastructure/adapters/out/eslint/query-eslint-config.js",
      }],
    });
    expect(infiniteQueryPropertyOrder.fix).toMatch(/move queryFn before getPreviousPageParam and getNextPageParam/i);
  });
});
