import { describe, expect, it } from "vitest";
import { inspectRule, lintMessageRegistry } from "@/domain/rules/registry/index.js";

describe("independent server boundary requirements", () => {
  it.each(Array.from({ length: 10 }, (_, index) => `BOUNDARY-${index + 47}`.replace(/-(\d\d)$/, "-0$1")))("registers %s with explicit activation and native executor", (code) => {
    const result = inspectRule(lintMessageRegistry, code);
    expect(result.rule.kind).toBe("rule");
    expect(result.rule.summary).toBeTruthy();
    expect(result.rule.reason).toBeTruthy();
    expect(result.rule.fix).toBeTruthy();
    expect(result.rule.executors).toContainEqual(expect.objectContaining({ provider: "repoatlas", integration: "native", rule: "server-architecture" }));
    expect(result.configuration.inputs).toContainEqual(expect.objectContaining({ path: "applications.<id>.architecture", role: "requirement-activation" }));
  });
  it("keeps domain and application environment controls independent", () => {
    expect(inspectRule(lintMessageRegistry, "BOUNDARY-049").rule.summary).not.toBe(inspectRule(lintMessageRegistry, "BOUNDARY-050").rule.summary);
  });
});
