import { expect, it } from "vitest";

import { getRuleGuide, getRuleInspection } from "@monoatlas/analyzer/architecture";
import { inspectRule, lintMessageRegistry } from "@monoatlas/analyzer/registry";

it("presents the same built-in rule, diagnostic template and controls as CLI inspection", () => {
  for (const { code } of getRuleGuide()) {
    expect(getRuleInspection(code)).toEqual(inspectRule(lintMessageRegistry, code));
  }
  expect(() => getRuleInspection("UNKNOWN-000")).toThrow(RangeError);
});
