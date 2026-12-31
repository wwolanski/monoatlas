import { describe, expect, it } from "vitest";

import { extensionRealizationMessages } from "#src/features/rules/domain/registry/architecture/extension-realization.js";
import { collectRuleDefinitions, inspectRule, validateRuleRegistry } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

describe("A08 extension realization registry contracts", () => {
  it.each(Object.values(extensionRealizationMessages))("publishes $code with its own requirement and native executor", (definition) => {
    const inspection = inspectRule(lintMessageRegistry, definition.code);
    expect(inspection.rule).toMatchObject({
      kind: "rule", certainty: "static-approximation",
      parametersSchema: { additionalProperties: false },
    });
    expect(inspection.rule.parametersSchema.required).toContain("extension");
    expect(inspection.rule.executors[0]).toMatchObject({ provider: "monoatlas", integration: "native" });
    expect(inspection.configuration.defaults.severity).toBe("error");
    expect(definition.summary.trim()).not.toBe("");
    expect(definition.reason.trim()).not.toBe("");
    expect(definition.fix.trim()).not.toBe("");
    expect(inspection.configuration.inputs).toEqual(expect.arrayContaining([
      expect.objectContaining({ role: "requirement-activation" }),
      expect.objectContaining({ role: "checker-facts" }),
    ]));
  });

  it("uses a separate native route for observed port relations", () => {
    const portRules = ["API-027", "API-028", "BOUNDARY-077"];
    const codes = Object.values(extensionRealizationMessages).map(({ code }) => code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(Object.values(extensionRealizationMessages)
      .filter(({ executors }) => executors[0].rule === "port-realization").map(({ code }) => code)).toEqual(portRules);
  });

  it("rejects missing execution and repair contracts and retains one project-validation rule", () => {
    const definition = extensionRealizationMessages.clientStateDefinition;
    expect(() => validateRuleRegistry({ architecture: { definition: { ...definition, executors: [] } } }))
      .toThrow(/executors must declare at least one executor/);
    expect(() => validateRuleRegistry({ architecture: { definition: { ...definition, fix: "" } } }))
      .toThrow(/fix must be a non-empty string/);
    const registry = validateRuleRegistry(lintMessageRegistry);
    expect(collectRuleDefinitions(registry).map(({ definition }) => definition).filter(({ kind }) => kind === "project-validation").map(({ code }) => code))
      .toEqual(["TYPECHECK-001"]);
  });
});
