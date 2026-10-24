import { Linter } from "eslint";
import { describe, expect, it } from "vitest";
import { hasBuiltinEslintExecutor } from "@/infrastructure/eslint/base-eslint-config.js";
import {
  builtinEslintExecutorAvailability,
  shippedEslintIntegrations,
} from "@/infrastructure/eslint/integration-descriptors.js";
import { collectRuleDefinitions, lintMessageRegistry } from "@/domain/rules/registry/index.js";
import { repositoryControlCoverage } from "@/infrastructure/repository/control-coverage.js";

const integrations = new Set(["core-rule", "eslint-plugin", "custom-eslint-rule"]);
const key = ({ provider, integration, rule }) => `${provider}:${integration}:${rule}`;
const shipped = shippedEslintIntegrations.flatMap(({ provider, integration, rules }) =>
  rules.map((rule) => ({ provider, integration, rule })));
const registered = collectRuleDefinitions(lintMessageRegistry).flatMap(({ definition }) =>
  definition.executors.filter((executor) => integrations.has(executor.integration)));

describe("shipped ESLint integration descriptors", () => {
  it("confirms descriptors against real plugin implementations and registered identities", () => {
    const identities = new Set(registered.map(key));
    expect(shipped.length).toBeGreaterThan(40);
    expect(new Set(shipped.map(key)).size).toBe(shipped.length);
    for (const executor of shipped) {
      expect(identities.has(key(executor)), key(executor)).toBe(true);
      expect(hasBuiltinEslintExecutor(executor), key(executor)).toBe(true);
      expect(builtinEslintExecutorAvailability(executor)).toBe("available");
      if (executor.integration === "core-rule") {
        expect(() => new Linter().verify("", [{ rules: { [executor.rule]: "error" } }])).not.toThrow();
      }
    }
    for (const executor of registered) {
      expect(builtinEslintExecutorAvailability(executor), key(executor)).toBe(
        hasBuiltinEslintExecutor(executor) ? "available" : "unknown",
      );
    }
  });

  it("keeps registry-only and mismatched executor identities unknown", () => {
    for (const executor of [
      { provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/not-shipped" },
      { provider: "other-plugin", integration: "eslint-plugin", rule: "react-hooks/rules-of-hooks" },
      { provider: "eslint", integration: "eslint-plugin", rule: "no-restricted-syntax" },
    ]) {
      expect(builtinEslintExecutorAvailability(executor)).toBe("unknown");
      expect(hasBuiltinEslintExecutor(executor)).toBe(false);
      const coverage = repositoryControlCoverage({
        config: { root: "/repository", rules: {}, ignores: [], tools: { eslint: { enabled: true } } },
        registry: { custom: { absent: { code: "CUSTOM-001", executors: [executor] } } },
      });
      expect(coverage.rules[0]).toMatchObject({ status: "not-run", executors: [{ availability: "unknown" }] });
    }
  });
});
