import vitest from "@vitest/eslint-plugin";
import { describe, expect, it } from "vitest";

import { hasBuiltinEslintExecutor } from "#src/features/analysis/infrastructure/eslint/base-eslint-config.js";
import { inspectRule } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

describe("Vitest rule registry", () => {
  it("publishes actionable MonoAtlas requirements for every recommended plugin rule", () => {
    const definitions = Object.values(lintMessageRegistry.vitest).flatMap((definition) => {
      const executor = definition.executors.find(({ provider }) => provider === "@vitest/eslint-plugin");
      return executor ? [{ definition, executor }] : [];
    });
    const registered = [...new Set(definitions
      .map(({ executor }) => executor.rule)
      .sort())];
    const recommended = Object.keys(vitest.configs.recommended.rules).sort();

    expect(registered).toEqual(recommended);
    for (const { definition, executor } of definitions) {
      const inspection = inspectRule(lintMessageRegistry, definition.code);
      expect(inspection.rule.summary).toMatch(/\S/);
      expect(inspection.rule.reason).toMatch(/\S/);
      expect(inspection.rule.fix).toMatch(/\S/);
      expect(hasBuiltinEslintExecutor(executor)).toBe(true);
      const upstreamSeverity = Object.entries(vitest.configs.recommended.rules)
        .find(([name]) => name === executor.rule)?.[1];
      expect(inspection.configuration.defaults).toMatchObject({
        enabled: true,
        severity: upstreamSeverity === "warn" ? "warning" : upstreamSeverity,
        exceptions: [],
      });
    }
  });

  it("maps every message emitted by split upstream rules to exactly one public requirement", () => {
    const definitions = Object.values(lintMessageRegistry.vitest);
    const splitRules = new Set(definitions.flatMap(({ executors }) =>
      executors.filter(({ messageIds }) => messageIds).map(({ rule }) => rule)));

    for (const rule of splitRules) {
      const mapped = definitions.flatMap(({ code, executors }) => executors
        .filter((executor) => executor.rule === rule)
        .flatMap((executor) => {
          if (!executor.messageIds) throw new Error(`Missing message IDs for ${code}`);
          return executor.messageIds.map((messageId) => {
            expect(messageId.startsWith(`${code}::`)).toBe(true);
            return messageId.slice(messageId.indexOf("::") + 2);
          });
        }));
      const messages = vitest.rules[rule.slice("vitest/".length)].meta?.messages;
      if (!messages) throw new Error(`Missing upstream messages for ${rule}`);
      expect(mapped.sort()).toEqual(Object.keys(messages).sort());
      expect(new Set(mapped).size).toBe(mapped.length);
    }
  });

  it("registers the hoisted API placement check as a warning under the v3 Vitest profile", () => {
    const definition = Object.values(lintMessageRegistry.vitest).find(({ code }) => code === "VITEST-040");
    expect(definition).toMatchObject({
      code: "VITEST-040",
      defaultSeverity: "warning",
      provider: "oxlint",
      executors: [{ provider: "oxlint", integration: "native", rule: "vitest/hoisted-apis-on-top" }],
    });
    expect(definition?.summary).toMatch(/\S/);
    expect(definition?.reason).toMatch(/\S/);
    expect(definition?.fix).toMatch(/\S/);
    expect(definition?.details[0]).toMatch(/\S/);
    expect(inspectRule(lintMessageRegistry, "VITEST-040").rule.id).toBe("VITEST-040");
  });
});
