/*
 * @scenario-id monoatlas-analyzer-contracts-eslint-integration-descriptors
 * @targets package:analyzer
 * @scenario confirms descriptors against real plugin implementations and registered identities
 * @flow Read the declared public contract → inspect or exercise the consumer-facing package boundary → compare its result.
 * @expect The analyzer reports the verified result: confirms descriptors against real plugin implementations and registered identities
 */

import { Linter } from "eslint";
import { describe, expect, it } from "vitest";

import {
  builtinEslintExecutorAvailability,
} from "#src/features/analysis/domain/integration-descriptors.js";
import { hasBuiltinEslintExecutor } from "#src/features/analysis/infrastructure/eslint/base-eslint-config.js";
import { lintIntegrations } from "#src/features/architecture/contracts.js";
import { repositoryControlCoverage } from "#src/features/inspection/composition/control-coverage.js";
import { collectRuleDefinitions } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

const integrations = new Set(["core-rule", "eslint-plugin", "custom-eslint-rule"]);
const nativeIntegrations = new Set(["native"]);
const registeredIntegrations = new Set([...integrations, ...nativeIntegrations]);
const key = ({ provider, integration, rule }: { provider: string; integration: string; rule: string }) => `${provider}:${integration}:${rule}`;
const shipped = lintIntegrations.flatMap(({ provider, integration, rules }) =>
  rules.map((rule) => ({ provider, integration, rule })));
const shippedEslint = shipped.filter(({ integration }) => integrations.has(integration));
const shippedNative = shipped.filter(({ integration }) => nativeIntegrations.has(integration));
const registered = collectRuleDefinitions(lintMessageRegistry).flatMap(({ definition }) =>
  definition.executors.filter((executor) => registeredIntegrations.has(executor.integration)));
const registeredEslint = registered.filter(({ integration }) => integrations.has(integration));

describe("shipped ESLint integration descriptors", () => {
  it("confirms descriptors against real plugin implementations and registered identities", () => {
    const identities = new Set(registered.map(key));
    expect(shippedEslint.length).toBeGreaterThan(40);
    expect(new Set(shippedEslint.map(key)).size).toBe(shippedEslint.length);
    const shippedResults = shippedEslint.map((executor) => ({
      identityRegistered: identities.has(key(executor)),
      builtin: hasBuiltinEslintExecutor(executor),
      availability: builtinEslintExecutorAvailability(executor),
      coreRuleLoads: executor.integration !== "core-rule"
        || !new Linter().verify("", [{ rules: { [executor.rule]: "error" } }]).some(({ fatal }) => fatal),
    }));
    expect(shippedResults).toEqual(shippedEslint.map(() => ({
      identityRegistered: true, builtin: true, availability: "available", coreRuleLoads: true,
    })));
    expect(shippedNative).toHaveLength(24);
    expect(new Set(shippedNative.map(key)).size).toBe(24);
    for (const executor of shippedNative) {
      expect(identities.has(key(executor)), key(executor)).toBe(true);
      expect(hasBuiltinEslintExecutor(executor), key(executor)).toBe(false);
      expect(builtinEslintExecutorAvailability(executor), key(executor)).toBe("available");
    }
    for (const executor of registeredEslint) {
      expect(builtinEslintExecutorAvailability(executor), key(executor)).toBe(
        hasBuiltinEslintExecutor(executor) ? "available" : "unknown",
      );
    }
  });

  it("keeps registry-only and mismatched executor identities unknown", () => {
    for (const executor of [
      { provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/not-shipped" },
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
