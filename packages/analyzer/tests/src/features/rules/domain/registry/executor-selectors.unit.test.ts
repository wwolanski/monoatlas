import { describe, expect, it } from "vitest";

import { selectRuleExecutors } from "#src/features/rules/domain/registry/executor-selectors.js";

const registry = {
  tests: {
    firstPolicy: {
      code: "TEST-101",
      executors: [
        { provider: "monoatlas", integration: "native", rule: "testing-static-policy" },
        { provider: "oxlint", integration: "native", rule: "vitest/no-focused-tests" },
      ],
    },
    secondPolicy: {
      code: "TEST-102",
      executors: [{ provider: "monoatlas", integration: "native", rule: "testing-static-policy" }],
    },
  },
};

describe("rule executor registry selector", () => {
  it("returns each registered rule ID for an exact provider, integration and rule triple", () => {
    expect(selectRuleExecutors(registry, {
      provider: "monoatlas", integration: "native", rule: "testing-static-policy",
    })).toEqual([
      { ruleId: "TEST-101", provider: "monoatlas", integration: "native", rule: "testing-static-policy" },
      { ruleId: "TEST-102", provider: "monoatlas", integration: "native", rule: "testing-static-policy" },
    ]);
  });

  it("does not collapse identities that differ by provider or integration", () => {
    expect(selectRuleExecutors(registry, {
      provider: "oxlint", integration: "eslint-plugin", rule: "vitest/no-focused-tests",
    })).toEqual([]);
    expect(selectRuleExecutors(registry, {
      provider: "oxlint", integration: "native", rule: "vitest/no-focused-tests",
    })).toEqual([{
      ruleId: "TEST-101", provider: "oxlint", integration: "native", rule: "vitest/no-focused-tests",
    }]);
  });
});
