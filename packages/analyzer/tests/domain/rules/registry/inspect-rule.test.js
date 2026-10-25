import { describe, expect, it } from "vitest";

import {
  formatRuleInspection,
  inspectRule,
  INSPECTION_API_VERSION,
  collectRuleDefinitions,
  mergeRuleRegistries,
  validateRuleConfiguration,
  validateRuleRegistry,
} from "@/domain/rules/registry/inspect-rule.js";
import { defineMessage } from "@/domain/rules/registry/define-message.js";
import { lintMessageRegistry } from "@/domain/rules/registry/index.js";

describe("rule inspection API", () => {
  it("returns a versioned full control schema for an option-bearing rule", () => {
    const inspection = inspectRule(lintMessageRegistry, "import-002");
    const objectControl = inspection.configuration.schema.oneOf[1];

    expect(inspection).toMatchObject({
      apiVersion: "repoatlas.rule-inspection/v2",
      rule: {
        id: "IMPORT-002",
        name: "noRelativeInternalImports",
        category: "relativeImports",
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
    expect(INSPECTION_API_VERSION).toBe("repoatlas.rule-inspection/v2");
    expect(objectControl.additionalProperties).toBe(false);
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
    const inspection = inspectRule(lintMessageRegistry, "ARCH-031");
    expect(inspection.configuration.architecture).toEqual({
      status: "declared",
      effects: ["ui-hook-placement"],
      reason: "This rule enforces the feature UI hooks directory for presentation hooks.",
    });
    expect(formatRuleInspection(inspection)).toContain(
      "Architecture mapping: declared; effects: ui-hook-placement — This rule enforces the feature UI hooks directory for presentation hooks.",
    );
  });

  it("reports an empty options object for rules without custom options", () => {
    const inspection = inspectRule(lintMessageRegistry, "TYPECHECK-001");
    const options = inspection.configuration.schema.oneOf[1].properties.options;

    expect(options).toMatchObject({
      type: "object",
      default: {},
      properties: {},
      additionalProperties: false,
    });
    expect(inspection.configuration.options.supported).toBe(false);
  });

  it("gives every public rule an explicit and valid configuration contract", () => {
    expect(() => validateRuleRegistry(lintMessageRegistry)).not.toThrow();
    const definitions = collectRuleDefinitions(lintMessageRegistry);
    expect(definitions).toHaveLength(116);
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
          [definition.code]: { options: {} },
        }),
      ).not.toThrow();
      if (
        Object.keys(definition.configuration.optionsSchema.properties ?? {})
          .length === 0
      ) {
        expect(() =>
          validateRuleConfiguration(lintMessageRegistry, {
            [definition.code]: { options: { undocumented: true } },
          }),
        ).toThrow(/additional properties/);
      }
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
    expect(() =>
      mergeRuleRegistries(lintMessageRegistry, {
        custom: { duplicate: custom.custom.customRule, malformed: {} },
      }),
    ).toThrow();
    expect(() => validateRuleRegistry({ custom: { malformed: {} } })).toThrow(
      /defineMessage/,
    );
  });

  it("rejects examples that do not satisfy the published configuration schema", () => {
    const invalidExample = defineMessage({
      code: "CUSTOM-002",
      summary: "Custom rule with an invalid example.",
      configuration: {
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
            config: { options: { limit: 0 } },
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
      /Unknown RepoAtlas rule ID.*Available IDs/,
    );
    expect(() => inspectRule(lintMessageRegistry, "")).toThrow(/non-empty/);
  });
});
