import path from "node:path";

import { describe, expect, it } from "vitest";

import { repositoryRelativeRulePath } from "#src/features/repository/infrastructure/adapters/out/rule-controls.js";
import { isRuleEnabled, isRuleExcepted } from "#src/features/rules/domain/rule-controls.js";
import {
  isRuleEnabled as isExtensionRuleEnabled,
  isRuleExcepted as isExtensionRuleExcepted,
} from "@monoatlas/analyzer/extension";

const rules = { CUSTOM: { exceptions: ["src/private/**"] } };

describe("rule exception path policy", () => {
  it("matches normalized repository paths and delegates absolute filenames to the adapter", () => {
    const root = "/repositories/app";
    for (const file of ["src/private/file.js", "./src/private/../private/file.js"]) {
      expect(isRuleExcepted(rules, "CUSTOM", file)).toBe(true);
      expect(isRuleEnabled(rules, "CUSTOM", file)).toBe(false);
    }
    expect(isExtensionRuleExcepted(rules, "CUSTOM", "/repositories/app/src/private/file.js", { root })).toBe(true);
    expect(isExtensionRuleExcepted(rules, "CUSTOM", "/repositories/other/src/private/file.js", { root })).toBe(false);
    expect(isRuleExcepted(rules, "CUSTOM", "src\\private\\file.js")).toBe(true);
  });

  it.each([
    ["C:\\repositories\\app", "C:\\repositories\\app\\src\\private\\file.js"],
    ["C:/repositories/app", "c:/repositories/app/src/private/file.js"],
    ["\\\\server\\share\\app", "\\\\server\\share\\app\\src\\private\\file.js"],
  ])("converts Windows drive and UNC filenames before matching (%s)", (root, file) => {
    const relative: unknown = repositoryRelativeRulePath(file, root, path.win32);
    if (typeof relative !== "string") throw new Error("Missing repository path");
    expect(relative).toBe("src/private/file.js");
    expect(isRuleExcepted(rules, "CUSTOM", relative)).toBe(true);
    expect(isRuleEnabled(rules, "CUSTOM", relative)).toBe(false);
  });

  it("keeps files from other Windows drives outside repository exceptions", () => {
    const relative: unknown = repositoryRelativeRulePath("D:\\src\\private\\file.js", "C:\\repositories\\app", path.win32);
    if (typeof relative !== "string") throw new Error("Missing repository path");
    expect(isRuleExcepted(rules, "CUSTOM", relative)).toBe(false);
  });

  it("keeps public extension matching relative to CWD when root is omitted", () => {
    const file = path.resolve("src/private/file.js");
    expect(isExtensionRuleExcepted(rules, "CUSTOM", file)).toBe(true);
    expect(isExtensionRuleEnabled(rules, "CUSTOM", file)).toBe(false);
    expect(isExtensionRuleExcepted(rules, "CUSTOM", file, { root: path.resolve("elsewhere") })).toBe(false);
  });
});
