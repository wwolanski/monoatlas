import { describe, expect, it } from "vitest";
import vitest from "@vitest/eslint-plugin";

import { hasBuiltinEslintExecutor } from "@/infrastructure/eslint/base-eslint-config.js";
import { lintMessageRegistry } from "@/domain/rules/registry/index.js";
import { inspectRule } from "@/domain/rules/registry/inspect-rule.js";

describe("Vitest rule registry", () => {
  it("publishes one actionable RepoAtlas rule for every recommended plugin rule", () => {
    const definitions = Object.values(lintMessageRegistry.vitest);
    const registered = definitions
      .map((definition) => definition.executors[0].rule)
      .sort();
    const recommended = Object.keys(vitest.configs.recommended.rules).sort();

    expect(registered).toEqual(recommended);
    for (const definition of definitions) {
      const inspection = inspectRule(lintMessageRegistry, definition.code);
      expect(inspection.rule.summary).toMatch(/\S/);
      expect(inspection.rule.reason).toMatch(/\S/);
      expect(inspection.rule.fix).toMatch(/\S/);
      expect(hasBuiltinEslintExecutor(definition.executors[0])).toBe(true);
      const upstreamSeverity = vitest.configs.recommended.rules[definition.executors[0].rule];
      expect(inspection.configuration.defaults).toMatchObject({
        enabled: true,
        severity: upstreamSeverity === "warn" ? "warning" : upstreamSeverity,
        exceptions: [],
      });
    }
  });

  it("assigns stable VITEST IDs in the recommended preset's rule order", () => {
    const definitions = Object.values(lintMessageRegistry.vitest);
    expect(definitions.map(({ code }) => code)).toEqual(
      definitions.map((_definition, index) => `VITEST-${String(index + 1).padStart(3, "0")}`),
    );
    expect(definitions.map(({ executors }) => executors[0].rule)).toEqual(
      Object.keys(vitest.configs.recommended.rules),
    );
  });
});
