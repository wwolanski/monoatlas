import { describe, expect, it } from "vitest";

import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import { inspectRule, validateRuleConfiguration, validateRuleData, validateRuleRegistry } from "#src/features/rules/domain/registry/inspect-rule.js";
import { assertRuleContext, RULE_ENTRY_KINDS, RULE_SUBJECTS } from "#src/features/rules/domain/registry/rule-contract.js";

describe("stable rule contract", () => {
  const rule = (extra = {}) => defineMessage({ code: "PURITY-901", summary: "Input {{name}} stays unchanged.", reason: "Preserve {{name}}.", fix: "Create a copy.", subject: "input-write", ...extra });
  it("declares every interpolation value once, with a required schema", () => {
    const definition = rule();
    expect(definition).toMatchObject({ kind: "rule", family: "PURITY", subject: "input-write", templateDataSchema: { required: ["name"], additionalProperties: false } });
    expect(validateRuleData(definition, { name: "snapshot" }, "templateDataSchema")).toEqual({ name: "snapshot" });
    expect(() => validateRuleData(definition, {}, "templateDataSchema")).toThrow(/required/);
    expect(() => validateRuleData(definition, { name: undefined }, "templateDataSchema")).toThrow("required property 'name'");
    expect(() => rule({ templateDataSchema: { type: "object", properties: {} } })).toThrow(/placeholder/);
  });
  it("validates kinds, families, subjects and schemas without an atomic marker", () => {
    expect(RULE_ENTRY_KINDS).toEqual(["rule", "project-validation"]);
    expect(RULE_SUBJECTS).toContain("responsibility-location");
    for (const extra of [{ kind: "batch" }, { family: "misc rules" }, { subject: "anything" }, { parametersSchema: [] }, { templateDataSchema: [] }]) expect(() => rule(extra)).toThrow(TypeError);
    const invalidSchema = completeRule();
    Object.assign(invalidSchema, { parametersSchema: { type: "object", unknownKeyword: true } });
    expect(() => validateRuleRegistry({ purity: { invalid: invalidSchema } })).toThrow("Unsupported context schema keyword unknownKeyword");
    expect(() => rule({ parametersSchema: { type: "object", properties: { values: { type: "array", items: false } } } })).toThrow(/Context schemas must be objects/);
  });
  it("validates context independently of rule-control options", () => {
    const definition = rule({ parametersSchema: { type: "object", properties: { owner: { type: "string" }, limit: { type: "integer", minimum: 1 } }, required: ["owner"], additionalProperties: false } });
    expect(assertRuleContext(definition.parametersSchema, { owner: "orders", limit: 3 })).toEqual({ owner: "orders", limit: 3 });
    for (const data of [{}, { owner: 3 }, { owner: "orders", mode: "switch" }, { owner: "orders", limit: 0 }]) expect(() => assertRuleContext(definition.parametersSchema, data)).toThrow("context");
    expect(definition.configuration.optionsSchema.properties).toEqual({});
  });
  it.each([
    ["anyOf does not bypass required siblings", { type: "object", properties: { owner: { type: "string" } }, required: ["owner"], anyOf: [{ type: "object" }] }, {}, false],
    ["anyOf does not bypass a sibling range", { type: "number", minimum: 1, anyOf: [{ type: "number" }] }, 0, false],
    ["anyOf accepts a valid alternative and its siblings", { type: "number", minimum: 1, anyOf: [{ const: 2 }, { const: 3 }] }, 2, true],
    ["const compares object values", { type: "object", const: { owner: "orders", paths: ["a", "b"] } }, { paths: ["a", "b"], owner: "orders" }, true],
    ["const preserves array order", { type: "array", const: ["a", "b"] }, ["b", "a"], false],
    ["enum ignores object key order", { type: "object", enum: [{ owner: "orders", limit: 3 }] }, { limit: 3, owner: "orders" }, true],
    ["enum distinguishes different values", { type: "object", enum: [{ owner: "orders", limit: 3 }] }, { limit: 4, owner: "orders" }, false],
    ["minLength counts Unicode characters", { type: "string", minLength: 2 }, "😀", false],
    ["patterns use Unicode characters", { type: "string", pattern: "^.$" }, "😀", true],
    ["NaN is not a JSON number", { type: "number" }, NaN, false],
    ["infinity is not a JSON number", { type: "number" }, Infinity, false],
    ["a numeric range rejects NaN without a type keyword", { minimum: 0 }, NaN, false],
    ["a numeric range rejects infinity without a type keyword", { minimum: 0 }, Infinity, false],
    ["a numeric range rejects negative infinity without a type keyword", { maximum: 0 }, -Infinity, false],
    ["prototype properties are not declared fields", { type: "object", properties: {}, additionalProperties: false }, { constructor: "orders" }, false],
    ["inherited fields do not belong to the context", { type: "object", properties: {}, additionalProperties: false }, { __proto__: { inherited: "orders" } }, true],
    ["inherited fields do not satisfy required context", { type: "object", properties: { owner: { type: "string" } }, required: ["owner"] }, { __proto__: { owner: "orders" } }, false],
  ])("keeps application and diagnostic validation consistent: %s", (_name, contextSchema, value, accepted) => {
    const definition = rule({ parametersSchema: {
      type: "object", properties: { context: contextSchema }, required: ["context"], additionalProperties: false,
    } });
    const data = { context: value };
    const application = () => assertRuleContext(definition.parametersSchema, data);
    const diagnostic = () => validateRuleData(definition, data);
    const outcome = (validate: () => unknown) => {
      try {
        return { threw: false, value: validate() };
      } catch {
        return { threw: true, value: undefined };
      }
    };
    const applicationOutcome = outcome(application);
    const diagnosticOutcome = outcome(diagnostic);
    expect(applicationOutcome).toEqual({ threw: !accepted, value: accepted ? data : undefined });
    expect(diagnosticOutcome).toEqual({ threw: !accepted, value: accepted ? data : undefined });
  });
  it("rejects an absent migrated ID with its concrete successors", () => {
    expect(() => inspectRule({}, "ARCH-029")).toThrow(/Retired.*BOUNDARY-031.*PURITY-001.*PURITY-002/);
    expect(() => validateRuleConfiguration({}, { "ARCH-029": false })).toThrow(/Retired.*BOUNDARY-031/);
  });
  it.each(["ARCH-001", "ARCH-033", "REACT-001", "STRUCTURE-002", "DEPS-006", "TEST-004", "TYPESCRIPT-002", "VITEST-015", "XSTATE-006"])("prevents re-registering retired requirement %s", (code) => {
    expect(() => validateRuleRegistry({ custom: { retired: defineMessage({ code, summary: "A retired requirement." }) } }))
      .toThrow(/retired MonoAtlas rule ID/);
  });

  const completeRule = () => rule({
    executors: [{ provider: "workspace", integration: "repository-check", rule: "input-snapshot" }],
    configuration: {
      architecture: { status: "unmapped", effects: [], reason: "This check examines snapshots independently of architecture decisions." },
      inputs: [{ path: "snapshot writes", role: "checker-facts", description: "Recognized writes identify whether the input is modified." }],
    },
  });
  const register = (definition: ReturnType<typeof completeRule>) => validateRuleRegistry({ purity: { snapshot: definition } });

  it("requires a complete registered contract while allowing staged message construction", () => {
    expect(() => register(completeRule())).not.toThrow();
    expect(() => rule()).not.toThrow();
    for (const field of ["summary", "reason", "fix"]) {
      for (const value of [undefined, null, "", "   ", 42]) {
        expect(() => register({ ...completeRule(), [field]: value })).toThrow(new RegExp(field));
      }
    }
    for (const field of ["kind", "family", "subject", "certainty", "defaultSeverity", "templateDataSchema", "parametersSchema"]) {
      const definition = completeRule();
      expect(Reflect.deleteProperty(definition, field)).toBe(true);
      expect(() => register(definition)).toThrow(new RegExp(field));
    }
    for (const field of ["architecture", "examples", "providerOptions"]) {
      const definition = completeRule();
      expect(Reflect.deleteProperty(definition.configuration, field)).toBe(true);
      expect(() => register(definition)).toThrow(new RegExp(field));
    }
    for (const code of ["purity-901", "PURITY", "PURITY-9", "PURITY-901 "]) {
      expect(() => register({ ...completeRule(), code })).toThrow(/public rule ID/);
    }
  });

  it("revalidates executor, input and architecture metadata after construction", () => {
    for (const executors of [[], [{ provider: "workspace", integration: "unknown", rule: "input-snapshot" }], [{ provider: "", integration: "native", rule: "input-snapshot" }]]) {
      expect(() => register({ ...completeRule(), executors })).toThrow(/executor/);
    }
    for (const inputs of [[], [{ path: "snapshot writes", role: "checker-facts" }], [{ path: " ", role: "checker-facts", description: "Input writes." }]]) {
      const definition = completeRule();
      Object.assign(definition.configuration, { inputs });
      expect(() => register(definition)).toThrow(/inputs/);
    }
    const definition = completeRule();
    Object.assign(definition.configuration, { architecture: { status: "declared", effects: [], reason: "No actual reference." } });
    expect(() => register(definition)).toThrow(/architecture.effects/);
  });

  it("rejects invalid schemas and stale template mappings at registration", () => {
    const definition = completeRule();
    Object.assign(definition, { parametersSchema: { type: "object", properties: { limit: { type: "not-a-type" } } } });
    expect(() => register(definition)).toThrow("schema is invalid");
    const missingData = completeRule();
    Object.assign(missingData, { templateDataSchema: { type: "object", properties: {}, additionalProperties: false } });
    expect(() => register(missingData)).toThrow(/placeholder name/);
    const invalidDetails = completeRule();
    Object.assign(invalidDetails, { details: "not an array" });
    expect(() => register(invalidDetails)).toThrow(/details/);
  });

  it.each(["parametersSchema", "templateDataSchema"] as const)("revalidates mutated %s contracts and data", (field) => {
    const definition = completeRule();
    const schema = { type: "object", properties: { name: { type: "string", minLength: 1 } }, required: ["name"], additionalProperties: false };
    Object.assign(definition, { [field]: schema });
    register(definition);
    expect(validateRuleData(definition, { name: "a" }, field)).toEqual({ name: "a" });
    schema.properties.name.minLength = 3;
    register(definition);
    expect(() => validateRuleData(definition, { name: "a" }, field)).toThrow(/characters/);
    expect(validateRuleData(definition, { name: "abc" }, field)).toEqual({ name: "abc" });
    schema.properties.name.type = "not-a-type";
    expect(() => register(definition)).toThrow("schema is invalid");
  });

  it("validates examples against the current options schema after a prior registration", () => {
    const definition = completeRule();
    const optionsSchema = { type: "object", properties: { limit: { type: "integer", minimum: 1 } }, additionalProperties: false };
    const examples = [{ description: "Set a threshold.", config: { enabled: true, severity: "error", exceptions: [], options: { limit: 2 } } }];
    Object.assign(definition.configuration, { optionsSchema, examples });
    expect(() => register(definition)).not.toThrow();
    optionsSchema.properties.limit.minimum = 3;
    expect(() => register(definition)).toThrow(/examples.*limit.*>= 3/);
  });
});
