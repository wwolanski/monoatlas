import { describe, expect, it } from "vitest";
import { defineMessage } from "@/domain/rules/registry/define-message.js";
import { assertRuleContext, RULE_ENTRY_KINDS, RULE_SUBJECTS } from "@/domain/rules/registry/rule-contract.js";
import { inspectRule, validateRuleConfiguration, validateRuleData, validateRuleRegistry } from "@/domain/rules/registry/inspect-rule.js";

describe("stable rule contract", () => {
  const rule = (extra = {}) => defineMessage({ code: "PURITY-901", summary: "Input {{name}} stays unchanged.", reason: "Preserve {{name}}.", fix: "Create a copy.", subject: "input-write", ...extra });
  it("declares every interpolation value once, with a required schema", () => {
    const definition = rule();
    expect(definition).toMatchObject({ kind: "rule", family: "PURITY", subject: "input-write", templateDataSchema: { required: ["name"], additionalProperties: false } });
    expect(validateRuleData(definition, { name: "snapshot" }, "templateDataSchema")).toEqual({ name: "snapshot" });
    expect(() => validateRuleData(definition, {}, "templateDataSchema")).toThrow(/required/);
    expect(() => validateRuleData(definition, { name: undefined }, "templateDataSchema")).toThrow();
    expect(() => rule({ templateDataSchema: { type: "object", properties: {} } })).toThrow(/placeholder/);
  });
  it("validates kinds, families, subjects and schemas without an atomic marker", () => {
    expect(RULE_ENTRY_KINDS).toEqual(["rule", "project-validation"]);
    expect(RULE_SUBJECTS).toContain("responsibility-location");
    for (const extra of [{ kind: "batch" }, { family: "misc rules" }, { subject: "anything" }, { parametersSchema: [] }, { templateDataSchema: [] }]) expect(() => rule(extra)).toThrow(TypeError);
    expect(() => validateRuleRegistry({ purity: { invalid: { ...rule(), parametersSchema: { type: "object", unknownKeyword: true } } } })).toThrow();
  });
  it("validates context independently of rule-control options", () => {
    const definition = rule({ parametersSchema: { type: "object", properties: { owner: { type: "string" }, limit: { type: "integer", minimum: 1 } }, required: ["owner"], additionalProperties: false } });
    expect(assertRuleContext(definition.parametersSchema, { owner: "orders", limit: 3 })).toEqual({ owner: "orders", limit: 3 });
    for (const data of [{}, { owner: 3 }, { owner: "orders", mode: "switch" }, { owner: "orders", limit: 0 }]) expect(() => assertRuleContext(definition.parametersSchema, data)).toThrow();
    expect(definition.configuration.optionsSchema.properties).toEqual({});
  });
  it("rejects an absent migrated ID with its concrete successors", () => {
    expect(() => inspectRule({}, "ARCH-029")).toThrow(/Retired.*BOUNDARY-031.*PURITY-001.*PURITY-002/);
    expect(() => validateRuleConfiguration({}, { "ARCH-029": false })).toThrow(/Retired.*BOUNDARY-031/);
  });
  it.each(["ARCH-001", "ARCH-033", "REACT-001", "STRUCTURE-002", "DEPS-006", "TEST-004", "TYPESCRIPT-002", "VITEST-015", "XSTATE-006"])("prevents re-registering retired requirement %s", (code) => {
    expect(() => validateRuleRegistry({ custom: { retired: defineMessage({ code, summary: "A retired requirement." }) } }))
      .toThrow(/retired RepoAtlas rule ID/);
  });
});
