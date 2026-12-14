import { expect, it } from "vitest";

import { publicGetRuleGuide, publicGetRuleInspection } from "#src/features/rules/domain/registry/public-contract.js";

it("matches public guide entries to inspection details and independent rule controls", () => {
  const guide = publicGetRuleGuide();
  for (const id of ["BOUNDARY-070", "API-020", "TYPECHECK-001"]) {
    const entry = guide.find(({ code }) => code === id);
    expect(entry).toBeDefined();
    const { rule, configuration } = publicGetRuleInspection(id);
    expect(rule).toMatchObject({ id, kind: entry?.kind, summary: entry?.summary });
    expect(configuration.path).toContain(id);
    expect(configuration.defaults.severity).toBe(entry?.severity);
  }
});

it("rejects an unknown rule instead of returning an unrelated guide entry", () => {
  expect(() => publicGetRuleInspection("MISSING-999")).toThrow(RangeError);
});
