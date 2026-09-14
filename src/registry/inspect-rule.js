const INSPECTION_API_VERSION = "repoatlas.rule-inspection/v1";
const JSON_SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema";

function definitionsIn(registry) {
  return Object.entries(registry).flatMap(([category, definitions]) =>
    Object.entries(definitions).map(([name, definition]) => ({
      category,
      name,
      definition,
    })),
  );
}

function controlSchema(definition) {
  return {
    $schema: JSON_SCHEMA_DIALECT,
    title: `RepoAtlas configuration for ${definition.code}`,
    description:
      `Value accepted at rules.${definition.code}. A boolean is shorthand for enabled.`,
    oneOf: [
      {
        type: "boolean",
        description: "Enable or disable the rule using shorthand notation.",
      },
      {
        type: "object",
        additionalProperties: false,
        properties: {
          enabled: {
            type: "boolean",
            default: true,
            description: "Whether the rule is enabled.",
          },
          severity: {
            type: "string",
            enum: ["info", "warning", "warn", "error"],
            default: definition.defaultSeverity,
            description: 'Diagnostic severity; "warn" is an alias for "warning".',
          },
          exceptions: {
            type: "array",
            default: [],
            uniqueItems: true,
            items: { type: "string", minLength: 1 },
            description:
              "Non-negated repository-relative glob patterns excluded from this rule.",
          },
          options: definition.configuration.optionsSchema,
        },
      },
    ],
  };
}

export function inspectRule(registry, ruleId) {
  if (typeof ruleId !== "string" || ruleId.trim() === "") {
    throw new TypeError("A non-empty RepoAtlas rule ID is required.");
  }
  const requestedId = ruleId.trim().toUpperCase();
  const match = definitionsIn(registry).find(
    ({ definition }) => definition.code?.toUpperCase() === requestedId,
  );
  if (!match) {
    const available = definitionsIn(registry)
      .map(({ definition }) => definition.code)
      .filter(Boolean)
      .sort();
    throw new Error(
      `Unknown RepoAtlas rule ID "${ruleId}". Available IDs: ${available.join(", ")}`,
    );
  }

  const { category, name, definition } = match;
  return {
    apiVersion: INSPECTION_API_VERSION,
    rule: {
      id: definition.code,
      name,
      category,
      summary: definition.summary,
      reason: definition.reason,
      fix: definition.fix,
      capability: definition.capability,
      certainty: definition.certainty,
      provider: definition.provider,
      tags: definition.tags,
      executors: definition.executors,
    },
    configuration: {
      path: `rules.${definition.code}`,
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

function describeOption(name, schema) {
  const type = schema.type ?? "any";
  const defaultValue = Object.hasOwn(schema, "default")
    ? `; default: ${JSON.stringify(schema.default)}`
    : schema["x-defaultFrom"]
      ? `; default from: ${schema["x-defaultFrom"]}`
      : "";
  return `  ${name} (${type}${defaultValue}) — ${schema.description ?? "No description."}`;
}

export function formatRuleInspection(inspection) {
  const { rule, configuration } = inspection;
  const objectVariant = configuration.schema.oneOf.find(
    (variant) => variant.type === "object",
  );
  const optionProperties = objectVariant.properties.options.properties ?? {};
  const lines = [
    `${rule.id} — ${rule.summary}`,
    `Category: ${rule.category}`,
    `Capability: ${rule.capability ?? "not specified"}`,
    `Certainty: ${rule.certainty}`,
    `Provider: ${rule.provider ?? "multiple"}`,
    `Configuration path: ${configuration.path}`,
    `Defaults: enabled=true, severity=${configuration.defaults.severity}, exceptions=[]`,
    "Controls: enabled, severity, exceptions, options",
    "Options:",
  ];

  const entries = Object.entries(optionProperties);
  if (entries.length === 0) lines.push("  No rule-specific options.");
  else lines.push(...entries.map(([name, schema]) => describeOption(name, schema)));

  if (configuration.examples.length > 0) {
    lines.push("Examples:");
    for (const example of configuration.examples) {
      lines.push(`  ${example.description}: ${JSON.stringify(example.config)}`);
    }
  }
  lines.push(`Machine-readable schema: repoatlas inspect-rule ${rule.id} --format json`);
  return lines.join("\n");
}

export { INSPECTION_API_VERSION };
