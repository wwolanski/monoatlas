import { describe, expect, it } from "vitest";

import { mutationPropertyOrder } from "#src/features/rules/domain/registry/query/mutation-property-order.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("QUERY-007 mutation option order", () => {
  it("maps to the official rule and puts optimistic context setup before error callbacks", () => {
    expectRegistryRule(mutationPropertyOrder, {
      code: "QUERY-007",
      provider: "@tanstack/eslint-plugin-query",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [{
        provider: "@tanstack/eslint-plugin-query",
        integration: "eslint-plugin",
        rule: "@tanstack/query/mutation-property-order",
        file: "src/features/analysis/infrastructure/adapters/out/eslint/query-eslint-config.js",
      }],
    });
    expect(mutationPropertyOrder.fix).toMatch(/move onMutate before onError and onSettled/i);
    expect(mutationPropertyOrder.fix).toMatch(/correct context type/i);
  });
});
