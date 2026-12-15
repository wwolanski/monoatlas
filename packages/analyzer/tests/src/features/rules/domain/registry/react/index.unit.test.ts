import reactHooks from "eslint-plugin-react-hooks";
import { describe, expect, it } from "vitest";

import { reactProviderMappings } from "#src/features/analysis/infrastructure/eslint/react-provider-adapter.js";
import { inspectRule } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

describe("atomic React hook rules", () => {
  const splitRuleIds = [
    "REACT-017", "REACT-018", "REACT-019", "REACT-020", "REACT-021",
    "REACT-022", "REACT-023", "REACT-024", "REACT-025", "REACT-026",
    "REACT-027", "REACT-028", "REACT-029", "REACT-030", "REACT-031",
    "REACT-032", "REACT-033", "REACT-034", "REACT-035", "REACT-036",
    "REACT-037", "REACT-038",
  ];

  it.each(splitRuleIds)("publishes %s as an independently controlled requirement", (code) => {
    const inspection = inspectRule(lintMessageRegistry, code);
    expect(inspection.rule).toMatchObject({ id: code, provider: "eslint-plugin-react-hooks" });
    expect(inspection.rule.summary).toMatch(/\S/);
    expect(inspection.rule.reason).toMatch(/\S/);
    expect(inspection.rule.fix).toMatch(/\S/);
    expect(inspection.rule.executors[0].rule).toMatch(/^monoatlas-react-hooks\//);
    expect(inspection.rule.executors[0].messageIds?.some((messageId) => messageId === code || messageId.startsWith(`${code}::`))).toBe(true);
    expect(inspection.configuration.defaults.enabled).toBe(true);
  });

  it("retires the former multi-requirement IDs and only wraps the recommended upstream rules", () => {
    expect(() => inspectRule(lintMessageRegistry, "REACT-001")).toThrow("Retired MonoAtlas rule ID");
    expect(() => inspectRule(lintMessageRegistry, "REACT-002")).toThrow("Retired MonoAtlas rule ID");
    expect(() => inspectRule(lintMessageRegistry, "REACT-004")).toThrow("Retired MonoAtlas rule ID");
    expect(() => inspectRule(lintMessageRegistry, "REACT-009")).toThrow("Retired MonoAtlas rule ID");
    const wrapped = Object.keys(reactProviderMappings).map((name) => `react-hooks/${name}`).sort();
    const recommended = Object.keys(reactHooks.configs.flat.recommended.rules)
      .filter((name) => name.startsWith("react-hooks/"))
      .sort();
    expect(wrapped).toEqual(recommended);
  });

  it("keeps one public requirement on each unsplit React provider rule", () => {
    for (const code of ["REACT-003", "REACT-005", "REACT-006", "REACT-007", "REACT-008", "REACT-010", "REACT-011", "REACT-012", "REACT-013", "REACT-014", "REACT-015", "REACT-016"]) {
      const definition = Object.values(lintMessageRegistry.react).find((entry) => entry.code === code);
      expect(definition?.executors[0].messageIds).toEqual([code]);
    }
  });
});
