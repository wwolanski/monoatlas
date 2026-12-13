import vitest from "@vitest/eslint-plugin";
import { describe, expect, it } from "vitest";

import { hasBuiltinEslintExecutor } from "#src/features/analysis/infrastructure/adapters/out/eslint/base-eslint-config.js";
import { inspectRule } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

describe("Vitest rule registry", () => {
  it("publishes actionable MonoAtlas requirements for every recommended plugin rule", () => {
    const definitions = Object.values(lintMessageRegistry.vitest);
    const registered = [...new Set(definitions
      .map((definition) => definition.executors[0].rule)
      .sort())];
    const recommended = Object.keys(vitest.configs.recommended.rules).sort();

    expect(registered).toEqual(recommended);
    for (const definition of definitions) {
      const inspection = inspectRule(lintMessageRegistry, definition.code);
      expect(inspection.rule.summary).toMatch(/\S/);
      expect(inspection.rule.reason).toMatch(/\S/);
      expect(inspection.rule.fix).toMatch(/\S/);
      expect(hasBuiltinEslintExecutor(definition.executors[0])).toBe(true);
      const upstreamSeverity = Object.entries(vitest.configs.recommended.rules)
        .find(([name]) => name === definition.executors[0].rule)?.[1];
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
});
