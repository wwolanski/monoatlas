import path from "node:path";

import { describe, expect, it } from "vitest";

import { repositoryRelativeRulePath } from "#src/features/repository/composition/operations/paths.js";
import { isRuleEnabled, isRuleExcepted } from "#src/features/rules/domain/rule-controls.js";

const rules = { CUSTOM: { exceptions: ["src/private/**"] } };

describe("rule exception path policy", () => {
  it("matches normalized repository paths", () => {
    for (const file of ["src/private/file.js", "./src/private/../private/file.js"]) {
      expect(isRuleExcepted(rules, "CUSTOM", file)).toBe(true);
      expect(isRuleEnabled(rules, "CUSTOM", file)).toBe(false);
    }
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

});
