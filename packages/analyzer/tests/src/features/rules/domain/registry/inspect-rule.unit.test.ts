import { describe, expect, it } from "vitest";

import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import {
  formatRuleInspection,
  inspectRule,
  collectRuleDefinitions,
  mergeRuleRegistries,
  validateRuleConfiguration,
  validateRuleRegistry,
  validateRuleData,
} from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import { INSPECTION_API_VERSION } from "#src/features/rules/domain/registry/static-inspection.js";

describe("rule inspection API", () => {
  it("returns a versioned full control schema for an option-bearing rule", () => {
    const inspection = inspectRule(lintMessageRegistry, "import-002");
    const objectControl = inspection.configuration.schema.oneOf[1];

    expect(inspection).toMatchObject({
      apiVersion: "monoatlas.rule-inspection/v3",
      rule: {
        id: "IMPORT-002",
        name: "noRelativeInternalImports",
        category: "relativeImports",
        kind: "rule",
        family: "IMPORT",
        subject: "import-specifier",
      },
      configuration: {
        path: "rules.IMPORT-002",
        defaults: { enabled: true, severity: "error", exceptions: [] },
        architecture: {
          status: "unmapped",
          effects: [],
          reason: expect.stringContaining("configured source roots and aliases"),
        },
      },
    });
    expect(INSPECTION_API_VERSION).toBe("monoatlas.rule-inspection/v3");
    expect(objectControl.additionalProperties).toBe(false);
    expect(objectControl.required).toEqual([
      "enabled",
      "severity",
      "exceptions",
      "options",
    ]);
    expect(() => validateRuleConfiguration(lintMessageRegistry, {
      "IMPORT-002": { enabled: true, severity: "error", exceptions: [], options: {} },
    })).not.toThrow();
    expect(() => validateRuleConfiguration(lintMessageRegistry, { "IMPORT-002": false })).not.toThrow();
    for (const control of [
      { severity: "error", exceptions: [], options: {} },
      { enabled: true, exceptions: [], options: {} },
      { enabled: true, severity: "error", options: {} },
      { enabled: true, severity: "error", exceptions: [] },
    ]) {
      expect(() => validateRuleConfiguration(lintMessageRegistry, { "IMPORT-002": control })).toThrow("rules.IMPORT-002");
    }
    if (!objectControl.properties) throw new Error("Missing rule control properties");
    expect(Object.keys(objectControl.properties)).toEqual([
      "enabled",
      "severity",
      "exceptions",
      "options",
    ]);
    expect(objectControl.properties.options).toMatchObject({
      type: "object",
      additionalProperties: false,
      properties: {
        canonicalAlias: { type: "string", "x-defaultFrom": "alias" },
        files: { type: "array", "x-defaultFrom": "paths.source" },
        relativePolicy: {
          type: "string",
          enum: ["forbid-all", "allow-within-module"],
          default: "forbid-all",
        },
      },
    });
    expect(inspection.configuration.examples).toHaveLength(1);
    expect(inspection.configuration.options.supported).toBe(true);
    expect(inspection.configuration.inputs.map(({ path }) => path)).toEqual([
      "paths.source",
      "alias",
    ]);
    expect(inspection.configuration.providerOptions.exposed).toBe(false);
  });

  it("serializes declared architecture effects and includes them in text output", () => {
    const inspection = inspectRule(lintMessageRegistry, "PLACEMENT-001");
    expect(inspection.configuration.architecture).toEqual({
      status: "declared",
      effects: ["ui-hook-placement"],
      reason: "This rule enforces the feature UI hooks directory for presentation hooks.",
    });
    expect(formatRuleInspection(inspection)).toContain(
      "Architecture mapping: declared; effects: ui-hook-placement — This rule enforces the feature UI hooks directory for presentation hooks.",
    );
  });

  it("preserves recognition guidance and the diagnostic template in inspection", () => {
    const definition = collectRuleDefinitions(lintMessageRegistry)
      .find(({ definition }) => definition.code === "XSTATE-001")?.definition;
    if (!definition) throw new Error("Missing XSTATE-001");
    const inspection = inspectRule(lintMessageRegistry, "XSTATE-001");
    const text = formatRuleInspection(inspection);

    expect(inspection.rule).toMatchObject({
      message: definition.message,
      details: definition.details,
    });
    expect(inspection.rule.details).toHaveLength(1);
    expect(text).toContain("Guidance:");
    expect(text).toContain(inspection.rule.details[0]);
    expect(text).toContain(`Diagnostic message template:\n${inspection.rule.message}`);
  });

  it("reports an empty options object for rules without custom options", () => {
    const inspection = inspectRule(lintMessageRegistry, "TYPECHECK-001");
    const options = inspection.configuration.schema.oneOf[1].properties?.options;

    expect(options).toMatchObject({
      type: "object",
      default: {},
      properties: {},
      additionalProperties: false,
    });
    expect(inspection.configuration.options.supported).toBe(false);
    expect(inspection.rule).toMatchObject({ kind: "project-validation", family: "TYPECHECK" });
    expect(formatRuleInspection(inspection)).toContain("Kind: project-validation; family: TYPECHECK");
  });

  it("gives every public rule an explicit and valid configuration contract", () => {
    expect(() => validateRuleRegistry(lintMessageRegistry)).not.toThrow();
    const definitions = collectRuleDefinitions(lintMessageRegistry);
    expect(definitions).toHaveLength(422);
    for (const { definition } of definitions) {
      expect(definition.configuration).toMatchObject({
        optionsSchema: {
          type: "object",
          additionalProperties: false,
        },
        examples: expect.any(Array),
        inputs: expect.any(Array),
        providerOptions: {
          exposed: expect.any(Boolean),
          reason: expect.any(String),
        },
      });
      expect(() =>
        validateRuleConfiguration(lintMessageRegistry, {
          [definition.code]: { enabled: true, severity: definition.defaultSeverity, exceptions: [], options: definition.configuration.optionsSchema.default ?? {} },
        }),
      ).not.toThrow();
      const rejectsUnknownOptions = definition.configuration.optionsSchema.additionalProperties === false;
      let undocumentedOptionError = null;
      try {
        validateRuleConfiguration(lintMessageRegistry, {
          [definition.code]: { options: { undocumented: true } },
        });
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        undocumentedOptionError = error;
      }
      expect(undocumentedOptionError?.message.includes("additional properties") ?? false).toBe(rejectsUnknownOptions);
    }
  });

  it("uses the published schema as runtime validation", () => {
    expect(() =>
      validateRuleConfiguration(lintMessageRegistry, {
        "QUALITY-001": { options: { maxLines: 0 } },
      }),
    ).toThrow(/maxLines.*>= 1/);
    expect(() =>
      validateRuleConfiguration(lintMessageRegistry, {
        "STRUCTURE-001": { options: { directory: "../outside" } },
      }),
    ).toThrow(/directory.*pattern/);
    expect(() =>
      validateRuleConfiguration(lintMessageRegistry, {
        "IMPORT-002": { options: { files: ["!src/generated/**"] } },
      }),
    ).toThrow(/files.*pattern/);
    expect(() =>
      validateRuleConfiguration(lintMessageRegistry, {
        "TYPECHECK-001": { exceptions: ["../outside/**"] },
      }),
    ).toThrow(/exceptions.*pattern/);
  });

  it("merges extension registries and rejects malformed or duplicate metadata", () => {
    const custom = {
      custom: {
        customRule: defineMessage({
          code: "CUSTOM-001",
          summary: "Custom rule.",
          reason: "This custom rule documents a project-specific requirement.",
          fix: "Apply the correction required by the registered executor.",
          configuration: {
            architecture: { status: "unmapped", effects: [], reason: "This custom rule has no declared architecture effects." },
            inputs: [{ path: "registered custom check", role: "checker-facts", description: "The custom executor evaluates its declared project-specific requirement." }],
          },
          executors: [
            {
              provider: "custom",
              integration: "native",
              rule: "custom-rule",
            },
          ],
        }),
      },
    };
    const merged = mergeRuleRegistries(lintMessageRegistry, custom);
    expect(inspectRule(merged, "CUSTOM-001").rule.name).toBe("customRule");
    const duplicateEntry = { custom: { duplicate: custom.custom.customRule } };
    expect(() => mergeRuleRegistries(duplicateEntry, duplicateEntry)).toThrow(
      "Duplicate registry entry registry.custom.duplicate",
    );
    expect(() => validateRuleRegistry({ custom: { malformed: {} } })).toThrow(
      /defineMessage/,
    );
  });

  it("rejects examples that do not satisfy the published configuration schema", () => {
    const invalidExample = defineMessage({
      code: "CUSTOM-002",
      summary: "Custom rule with an invalid example.",
      reason: "The custom option must satisfy the published configuration schema.",
      fix: "Set the limit to an integer of at least one.",
      configuration: {
        architecture: { status: "unmapped", effects: [], reason: "Option validation has no declared architecture effects." },
        inputs: [{ path: "custom rule options", role: "configuration", description: "The rule validates the configured limit against its published schema." }],
        optionsSchema: {
          type: "object",
          additionalProperties: false,
          properties: {
            limit: { type: "integer", minimum: 1 },
          },
        },
        examples: [
          {
            description: "Invalid limit.",
            config: { enabled: true, severity: "error", exceptions: [], options: { limit: 0 } },
          },
        ],
      },
      executors: [
        { provider: "custom", integration: "native", rule: "custom-rule" },
      ],
    });

    expect(() =>
      validateRuleRegistry({ custom: { invalidExample } }),
    ).toThrow(/examples\[0\].*limit.*>= 1/);
  });

  it("formats human-readable option defaults and rejects unknown IDs", () => {
    const text = formatRuleInspection(
      inspectRule(lintMessageRegistry, "STRUCTURE-001"),
    );

    expect(text).toContain("STRUCTURE-001 —");
    expect(text).toContain("directory (string; default from: paths.source)");
    expect(text).toContain("--format json");
    expect(() => inspectRule(lintMessageRegistry, "UNKNOWN-999")).toThrow(
      /Unknown MonoAtlas rule ID.*Available IDs/,
    );
    expect(() => inspectRule(lintMessageRegistry, "")).toThrow(/non-empty/);
  });

  it("rejects executor names and unknown public IDs in runtime rule controls", () => {
    expect(() => validateRuleConfiguration(lintMessageRegistry, { "boundaries/dependencies": false }))
      .toThrow(/boundaries\/dependencies.*BOUNDARY-001.*BOUNDARY-002/);
    expect(() => validateRuleConfiguration(lintMessageRegistry, { "local/state-engine": false }))
      .toThrow(/Retired executor local\/state-engine.*BOUNDARY-026.*STATE-005/);
    expect(() => validateRuleConfiguration(lintMessageRegistry, { "local/state-access": false }))
      .toThrow(/Retired executor local\/state-access.*BOUNDARY-032.*STATE-010/);
    expect(() => validateRuleConfiguration(lintMessageRegistry, { "local/ui-local-state": false }))
      .toThrow(/Retired executor local\/ui-local-state.*STATE-011.*STATE-013/);
    expect(() => validateRuleConfiguration(lintMessageRegistry, { "ARCH-028": false }))
      .toThrow(/Retired MonoAtlas rule ID "ARCH-028".*BOUNDARY-026.*STATE-005/);
    expect(() => validateRuleConfiguration(lintMessageRegistry, { "ARCH-030": false }))
      .toThrow(/Retired MonoAtlas rule ID "ARCH-030".*BOUNDARY-032.*STATE-010/);
    expect(() => validateRuleConfiguration(lintMessageRegistry, { "ARCH-032": false }))
      .toThrow(/Retired MonoAtlas rule ID "ARCH-032".*STATE-011.*STATE-013/);
    expect(() => validateRuleConfiguration(lintMessageRegistry, { "ARCH-999": false }))
      .toThrow(/Unknown or retired.*ARCH-999/);
  });

  it("keeps shared schema validation independent of rule identity and later edits", () => {
    const first = { code: "CUSTOM-010", parametersSchema: { type: "integer", minimum: 1 } };
    const second = { ...structuredClone(first), code: "CUSTOM-011" };
    expect(validateRuleData(first, 1)).toBe(1);
    expect(() => validateRuleData(second, 0)).toThrow(/CUSTOM-011/);
    first.parametersSchema.minimum = 2;
    expect(() => validateRuleData(first, 1)).toThrow(/CUSTOM-010/);
    expect(validateRuleData(second, 1)).toBe(1);
  });

  it("validates resolved parameters separately from diagnostic template data", () => {
    const definition = defineMessage({
      code: "CUSTOM-003",
      summary: "Value {{name}} must stay below the configured limit.",
      reason: "Values at or above the configured limit violate the custom requirement.",
      fix: "Keep the value below the configured limit.",
      configuration: { architecture: { status: "unmapped", effects: [], reason: "This value constraint has no declared architecture effects." }, inputs: [{ path: "configured limit and diagnostic value", role: "configuration-and-checker-facts", description: "The configured limit and checker-reported value determine the diagnostic." }] },
      parametersSchema: { type: "object", additionalProperties: false, required: ["limit"], properties: { limit: { type: "integer", minimum: 1 } } },
    });
    expect(validateRuleData(definition, { limit: 2 })).toEqual({ limit: 2 });
    expect(() => validateRuleData(definition, { limit: 0 })).toThrow(/parametersSchema/);
    expect(() => validateRuleData(definition, {}, "templateDataSchema")).toThrow(/name/);
    expect(() => validateRuleData(definition, { name: undefined }, "templateDataSchema")).toThrow(/name/);
    expect(validateRuleData(definition, { name: "output" }, "templateDataSchema")).toEqual({ name: "output" });
  });
});
