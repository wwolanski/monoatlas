import type { RuleDefinition, RuleInspectionRule, RuleRegistration } from "#src/features/rules/domain/registry/model.types.js";
import type { ControlSchema, RuleInspection } from "#src/features/rules/domain/registry/static-inspection.types.js";

export const INSPECTION_API_VERSION = "monoatlas.rule-inspection/v3";
const JSON_SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema";

export function controlSchema(definition: RuleDefinition, code = definition.code): ControlSchema {
  return {
    $schema: JSON_SCHEMA_DIALECT,
    title: `MonoAtlas configuration for ${code}`,
    description:
      `Value accepted at rules.${code}. A boolean is shorthand for enabled.`,
    oneOf: [
      {
        type: "boolean",
        description: "Enable or disable the rule using shorthand notation.",
      },
      {
        type: "object",
        additionalProperties: false,
        required: ["enabled", "severity", "exceptions", "options"],
        properties: {
          enabled: {
            type: "boolean",
            default: true,
            description: "Whether the rule is enabled.",
          },
          severity: {
            type: ["string", "null"],
            enum: [null, "info", "warning", "warn", "error"],
            default: definition.defaultSeverity,
            description: 'Diagnostic severity; null uses the rule default and "warn" is an alias for "warning".',
          },
          exceptions: {
            type: "array",
            default: [],
            uniqueItems: true,
            items: {
              type: "string",
              minLength: 1,
              pattern: "^(?![!/]|[A-Za-z]:/)(?!.*(?:^|/)\\.\\.(?:/|$)).+",
            },
            description:
              "Non-negated repository-relative glob patterns excluded from this rule.",
          },
          options: definition.configuration.optionsSchema,
        },
      },
    ],
  };
}

/** Shared by the CLI and the browser. Configuration validation stays in the Node adapter. */
export function createRuleInspection({ category, name, definition }: RuleRegistration): RuleInspection {
  const rule: RuleInspectionRule = {
    id: definition.code,
    kind: definition.kind,
    family: definition.family,
    subject: definition.subject,
    templateDataSchema: definition.templateDataSchema,
    parametersSchema: definition.parametersSchema,
    name,
    category,
    summary: definition.summary,
    message: definition.message,
    reason: definition.reason,
    details: definition.details,
    fix: definition.fix,
    capability: definition.capability,
    certainty: definition.certainty,
    provider: definition.provider,
    tags: definition.tags,
    executors: definition.executors,
  };
  return {
    apiVersion: INSPECTION_API_VERSION,
    rule,
    configuration: {
      path: `rules.${definition.code}`,
      architecture: definition.configuration.architecture,
      options: {
        supported:
          Object.keys(definition.configuration.optionsSchema.properties ?? {})
            .length > 0,
        schema: definition.configuration.optionsSchema,
      },
      inputs: definition.configuration.inputs,
      providerOptions: definition.configuration.providerOptions,
      defaults: {
        enabled: true,
        severity: definition.defaultSeverity,
        exceptions: [],
      },
      schema: controlSchema(definition),
      examples: definition.configuration.examples,
    },
  };
}
