import { describe, expect, it } from "vitest";

import { inspectRule } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

describe("independent server boundary requirements", () => {
  it.each(Array.from({ length: 12 }, (_, index) => `BOUNDARY-${index + 47}`.replace(/-(\d\d)$/, "-0$1")))("registers %s with explicit activation and native executor", (code) => {
    const result = inspectRule(lintMessageRegistry, code);
    expect(result.rule.kind).toBe("rule");
    expect(result.rule.summary).toBeTruthy();
    expect(result.rule.reason).toBeTruthy();
    expect(result.rule.fix).toBeTruthy();
    expect(result.rule.executors).toContainEqual(expect.objectContaining({ provider: "monoatlas", integration: "native", rule: "server-architecture" }));
    expect(result.configuration.inputs.some(({ role }) => role === "requirement-activation")).toBe(true);
  });
  it("keeps domain and application environment controls independent", () => {
    expect(inspectRule(lintMessageRegistry, "BOUNDARY-049").rule.summary).not.toBe(inspectRule(lintMessageRegistry, "BOUNDARY-050").rule.summary);
  });
  it("documents the evidence used by HTTP registration boundaries", () => {
    const inspect = (code: string) => inspectRule(lintMessageRegistry, code);
    const inputs = (code: string) => inspect(code).configuration.inputs;

    expect(inputs("BOUNDARY-051")).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "applications.<id>.architecture", role: "requirement-activation" }),
      expect.objectContaining({ path: "serverArchitecture.imports", role: "checker-facts" }),
    ]));
    expect(inputs("BOUNDARY-051").map(({ path }) => path)).not.toContain("applications.<id>.architecture.extensions.http.modules");
    expect(inputs("BOUNDARY-051").map(({ path }) => path)).not.toContain("serverArchitecture.imports.importedNames");

    expect(inputs("BOUNDARY-057")).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "applications.<id>.architecture.entries.public", role: "requirement-activation" }),
      expect.objectContaining({ path: "serverArchitecture.imports/effects", role: "checker-facts" }),
    ]));
    expect(inspect("BOUNDARY-057").rule.summary).toContain("re-export");
    expect(`${inspect("BOUNDARY-057").rule.summary} ${inspect("BOUNDARY-057").rule.reason} ${inspect("BOUNDARY-057").rule.fix}`)
      .not.toContain("index.ts");

    expect(inputs("BOUNDARY-058")).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "applications.<id>.architecture.extensions.http.modules", role: "requirement-activation" }),
      expect.objectContaining({ path: "serverArchitecture.files", role: "checker-facts" }),
    ]));
    expect(inputs("BOUNDARY-058").map(({ path }) => path)).not.toContain("serverArchitecture.imports/effects");
  });
});
