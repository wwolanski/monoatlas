import path from "node:path";

import { describe, expect, it } from "vitest";

import { isRuleEnabled, isRuleExcepted } from "@monoatlas/analyzer/extension";

const rules = { CUSTOM: { exceptions: ["src/private/**"] } };

describe("public extension rule exception path policy", () => {
  it("matches absolute filenames relative to the configured repository root", () => {
    const root = "/repositories/app";
    expect(isRuleExcepted(rules, "CUSTOM", "/repositories/app/src/private/file.js", { root })).toBe(true);
    expect(isRuleExcepted(rules, "CUSTOM", "/repositories/other/src/private/file.js", { root })).toBe(false);
  });

  it("keeps matching relative to CWD when root is omitted", () => {
    const file = path.resolve("src/private/file.js");
    expect(isRuleExcepted(rules, "CUSTOM", file)).toBe(true);
    expect(isRuleEnabled(rules, "CUSTOM", file)).toBe(false);
    expect(isRuleExcepted(rules, "CUSTOM", file, { root: path.resolve("elsewhere") })).toBe(false);
  });
});
