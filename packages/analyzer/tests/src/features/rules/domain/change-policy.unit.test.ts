import { describe, expect, it } from "vitest";

import { comparePolicyControls } from "#src/features/rules/domain/change-policy.js";

const config = {
  rules: {},
  ignores: [],
  tools: { eslint: { enabled: true }, typecheck: { enabled: true }, knip: { enabled: true } },
};

describe("static policy control comparison", () => {
  it("preserves custom public IDs for execution-time merged registry validation", () => {
    expect(comparePolicyControls(config, { ...config, rules: { "SELF-001": false } }))
      .toEqual([expect.objectContaining({ field: "rules.SELF-001", weakening: "yes", reasons: ["rule-disabled"] })]);
  });

  it("rejects executor aliases with their public replacement before comparison", () => {
    expect(() => comparePolicyControls(config, { ...config, rules: { "boundaries/dependencies": false } }))
      .toThrow(/boundaries\/dependencies.*BOUNDARY-001/);
  });

  it("rejects unknown IDs in built-in families and malformed custom IDs", () => {
    for (const id of ["BOUNDARY-999", "custom", "monoatlas-custom/check"]) {
      expect(() => comparePolicyControls(config, { ...config, rules: { [id]: false } }))
        .toThrow(/MonoAtlas rule/);
    }
  });

  it("validates parameter schemas and uses public severity defaults", () => {
    const control = (severity: "warning" | "error", options: Record<string, unknown> = {}) => ({ enabled: true, severity, exceptions: [], options });
    expect(() => comparePolicyControls(config, { ...config, rules: { "QUALITY-001": control("error", { maxLines: "many" }) } }))
      .toThrow(/maxLines/);
    expect(comparePolicyControls(config, { ...config, rules: { "BOUNDARY-001": control("warning") } }))
      .toEqual([expect.objectContaining({ field: "rules.BOUNDARY-001", reasons: ["severity-lowered"] })]);
  });
});
