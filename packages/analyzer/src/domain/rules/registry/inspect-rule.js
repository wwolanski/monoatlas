import Ajv2020 from "ajv/dist/2020.js";

import { getRuleCatalogGroup } from "#src/domain/rules/registry/catalog-groups.js";
import { defineMessage } from "#src/domain/rules/registry/define-message.js";
import { normalizeRuleContract } from "#src/domain/rules/registry/rule-contract.js";
import ruleIdMigration from "#src/domain/rules/rule-id-migration.json" with { type: "json" };

const INSPECTION_API_VERSION = "repoatlas.rule-inspection/v3";
const JSON_SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema";

export function collectRuleDefinitions(registry) {
  return Object.entries(registry).flatMap(([category, definitions]) =>
    Object.entries(definitions).map(([name, definition]) => ({
      category,
      name,
      definition,
    })),
  );
}

const ajv = new Ajv2020({ allErrors: true, strict: true, ownProperties: true });
ajv.addKeyword({ keyword: "x-defaultFrom", schemaType: "string" });
const validatorCache = new WeakMap();
const dataValidatorCache = new WeakMap();

function dataValidatorFor(definition, field) {
  const schema = definition[field];
  const key = JSON.stringify(schema);
  let validators = dataValidatorCache.get(definition);
  if (!validators) {
    validators = new Map();
    dataValidatorCache.set(definition, validators);
  }
  let cached = validators.get(field);
  if (!cached || cached.key !== key) {
    // Ajv caches by object identity; compile a snapshot when the contract changes.
    const snapshot = structuredClone(schema);
    cached = { key, validate: ajv.compile(snapshot) };
    // The returned function owns its compiled code; the WeakMap owns its lifetime.
    ajv.removeSchema(snapshot);
    validators.set(field, cached);
  }
  return cached.validate;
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

function validatorFor(definition) {
  const schema = controlSchema(definition);
  const key = JSON.stringify(schema);
  let cached = validatorCache.get(definition);
  if (!cached || cached.key !== key) {
    cached = { key, validate: ajv.compile(schema) };
    validatorCache.set(definition, cached);
  }
  return cached.validate;
}

export function inspectRule(registry, ruleId) {
  if (typeof ruleId !== "string" || ruleId.trim() === "") {
    throw new TypeError("A non-empty RepoAtlas rule ID is required.");
  }
  const requestedId = ruleId.trim().toUpperCase();
  const match = collectRuleDefinitions(registry).find(
    ({ definition }) => definition.code?.toUpperCase() === requestedId,
  );
  if (!match) {
    if (ruleIdMigration[requestedId]) throw new TypeError(`Retired RepoAtlas rule ID "${requestedId}". Migrate its controls to: ${ruleIdMigration[requestedId].join(", ")}. See the atomic rule ID migration map.`);
    const available = collectRuleDefinitions(registry)
      .map(({ definition }) => definition.code)
      .filter(Boolean)
      .sort();
    throw new Error(
      `Unknown RepoAtlas rule ID "${ruleId}". Available IDs: ${available.join(", ")}`,
    );
  }

  const { category, name, definition } = match;
  /** @type {import("#src/domain/rules/registry/model.js").RuleInspectionRule} */
  const rule = {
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

function definitionForControl(registry, identifier) {
  const definitions = collectRuleDefinitions(registry).map(({ definition }) => definition);
  const definition = definitions.find(({ code }) => code === identifier);
  if (definition) return definition;
  const executorName = ["repoatlas-boundaries/dependencies", "repoatlas-boundaries/dependencies-warning"].includes(identifier) ? "boundaries/dependencies" : identifier;
  if (identifier === "local/state-selectors") throw new TypeError("Retired executor local/state-selectors. Use public RepoAtlas IDs: BOUNDARY-031, PURITY-001, PURITY-002.");
  const retiredStateExecutors = {
    "local/state-engine": "ARCH-028",
    "local/state-access": "ARCH-030",
    "local/ui-local-state": "ARCH-032",
  };
  const retiredRuleId = retiredStateExecutors[identifier];
  if (retiredRuleId && ruleIdMigration[retiredRuleId]) {
    throw new TypeError(`Retired executor ${identifier}. Migrate its controls to: ${ruleIdMigration[retiredRuleId].join(", ")}. See the atomic rule ID migration map.`);
  }
  const replacements = definitions.filter(({ executors }) => executors.some(({ rule }) => rule === executorName || identifier.startsWith("boundaries/") && rule.startsWith("boundaries/"))).map(({ code }) => code).sort();
  if (replacements.length) throw new TypeError(`rules.${identifier} is an executor name. Use public RepoAtlas IDs: ${replacements.join(", ")}. Configure native provider options in the provider configuration.`);
  if (ruleIdMigration[identifier]) throw new TypeError(`Retired RepoAtlas rule ID "${identifier}". Migrate its controls to: ${ruleIdMigration[identifier].join(", ")}. See the atomic rule ID migration map.`);
  throw new TypeError(`Unknown or retired RepoAtlas rule ID "${identifier}". Use an active public ID from repoatlas rules; consult the rule migration map for retired IDs.`);
}

function assertDefinition(definition, location) {
  if (
    !definition ||
    typeof definition !== "object" ||
    typeof definition.code !== "string" ||
    definition.code === "" ||
    !definition.configuration?.optionsSchema
  ) {
    throw new TypeError(
      `${location} must be created with defineMessage() and expose configuration.optionsSchema`,
    );
  }
}

/** Structural completeness is enforceable; semantic atomicity still requires review. */
function assertCompleteDefinition(definition, location) {
  if (!/^[A-Z][A-Z0-9]*(?:-[A-Z][A-Z0-9]*)*-\d{3}$/.test(definition.code)) {
    throw new TypeError(`${location}.code must be an uppercase public rule ID ending in three digits`);
  }
  for (const field of ["summary", "reason", "fix"]) {
    if (typeof definition[field] !== "string" || !definition[field].trim()) {
      throw new TypeError(`${location}.${field} must be a non-empty string describing the requirement, rationale or repair`);
    }
  }
  for (const field of ["kind", "family", "subject", "certainty", "defaultSeverity", "templateDataSchema", "parametersSchema"]) {
    if (definition[field] === undefined || definition[field] === null) {
      throw new TypeError(`${location}.${field} must declare the public rule contract`);
    }
  }
  for (const field of ["architecture", "examples", "providerOptions"]) {
    if (definition.configuration[field] === undefined || definition.configuration[field] === null) {
      throw new TypeError(`${location}.configuration.${field} must declare the public configuration contract`);
    }
  }
  if (!Array.isArray(definition.details) || definition.details.some((detail) => typeof detail !== "string" || !detail.trim())) {
    throw new TypeError(`${location}.details must be an array of non-empty strings`);
  }
  if (!Array.isArray(definition.executors) || definition.executors.length === 0) {
    throw new TypeError(`${location}.executors must declare at least one executor`);
  }
  if (!Array.isArray(definition.configuration.inputs) || definition.configuration.inputs.length === 0) {
    throw new TypeError(`${location}.configuration.inputs must declare the exact configuration or checker-fact inputs with path, role and description`);
  }
  // Revalidate objects received through extensions, including mutations after construction.
  defineMessage(definition);
}

export function validateRuleRegistry(registry) {
  if (!registry || typeof registry !== "object" || Array.isArray(registry)) {
    throw new TypeError("Rule registry must be an object grouped by category.");
  }
  for (const [category, definitions] of Object.entries(registry)) {
    if (
      !definitions ||
      typeof definitions !== "object" ||
      Array.isArray(definitions)
    ) {
      throw new TypeError(`registry.${category} must be an object of rule definitions`);
    }
  }
  const ids = new Map();
  for (const { category, name, definition } of collectRuleDefinitions(registry)) {
    const location = `registry.${category}.${name}`;
    assertDefinition(definition, location);
    if (ruleIdMigration[definition.code] || definition.code.startsWith("ARCH-")) {
      const successors = ruleIdMigration[definition.code];
      throw new TypeError(`${location} declares retired RepoAtlas rule ID "${definition.code}". ${successors ? `Use: ${successors.join(", ")}. ` : ""}See the atomic rule ID migration map.`);
    }
    assertCompleteDefinition(definition, location);
    normalizeRuleContract(definition, [definition.diagnosticSummary ?? definition.summary, definition.reason, ...definition.details, definition.fix]);
    dataValidatorFor(definition, "parametersSchema");
    dataValidatorFor(definition, "templateDataSchema");
    const previous = ids.get(definition.code);
    if (previous) {
      throw new TypeError(
        `Duplicate rule ID "${definition.code}" in ${previous} and ${location}`,
      );
    }
    ids.set(definition.code, location);
    const validate = validatorFor(definition);
    for (const [index, example] of definition.configuration.examples.entries()) {
      if (!validate(example.config)) {
        throw new TypeError(
          `${location}.configuration.examples[${index}].config is invalid: ` +
            validationMessage(definition.code, validate.errors ?? []),
        );
      }
    }
  }
  return registry;
}

export function mergeRuleRegistries(base, extension = {}) {
  validateRuleRegistry(base);
  validateRuleRegistry(extension);
  const merged = Object.fromEntries(
    Object.entries(base).map(([category, definitions]) => [
      category,
      { ...definitions },
    ]),
  );
  for (const [category, definitions] of Object.entries(extension)) {
    const target = merged[category] ?? {};
    for (const [name, definition] of Object.entries(definitions)) {
      if (Object.hasOwn(target, name)) {
        throw new TypeError(
          `Duplicate registry entry registry.${category}.${name}`,
        );
      }
      target[name] = definition;
    }
    merged[category] = target;
  }
  return validateRuleRegistry(merged);
}

function validationMessage(ruleId, errors) {
  return errors
    .map((error) => {
      const path = error.instancePath
        ? error.instancePath.replaceAll("/", ".")
        : "";
      const additional = error.params?.additionalProperty
        ? ` (${error.params.additionalProperty})`
        : "";
      return `rules.${ruleId}${path} ${error.message}${additional}`;
    })
    .join("; ");
}

/** Validate configured built-in controls against the same schema exposed by CLI. */
export function validateRuleConfiguration(registry, ruleControls = {}) {
  for (const [identifier, value] of Object.entries(ruleControls)) {
    const definition = definitionForControl(registry, identifier);

    const validate = validatorFor(definition);
    if (!validate(value)) {
      throw new TypeError(validationMessage(identifier, validate.errors ?? []));
    }
  }
  return ruleControls;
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
  const group = getRuleCatalogGroup(rule.category, { code: rule.id, family: rule.family });
  const objectVariant = configuration.schema.oneOf.find(
    (variant) => variant.type === "object",
  );
  const optionProperties = objectVariant.properties.options.properties ?? {};
  const lines = [
    `${rule.id} — ${rule.summary}`,
    `Category: ${rule.category}`,
    ...(group ? [`Subcategory: ${group.label}`] : []),
    `Kind: ${rule.kind}; family: ${rule.family}; subject: ${rule.subject}`,
    `Capability: ${rule.capability ?? "not specified"}`,
    `Certainty: ${rule.certainty}`,
    `Provider: ${rule.provider ?? "multiple"}`,
    `Configuration path: ${configuration.path}`,
    `Architecture mapping: ${configuration.architecture.status}; effects: ${configuration.architecture.effects.join(", ") || "none"} — ${configuration.architecture.reason}`,
    `Defaults: enabled=true, severity=${configuration.defaults.severity}, exceptions=[]`,
    "Controls: enabled, severity, exceptions, options",
    "Object controls require all four fields; analysis never fills missing object properties from defaults.",
    "Options:",
  ];

  const entries = Object.entries(optionProperties);
  if (entries.length === 0) lines.push("  No rule-specific options.");
  else lines.push(...entries.map(([name, schema]) => describeOption(name, schema)));

  if (rule.details.length > 0) {
    lines.push("Guidance:");
    lines.push(...rule.details.map((detail) => `  ${detail}`));
  }
  lines.push(`Diagnostic message template:\n${rule.message}`);

  if (configuration.examples.length > 0) {
    lines.push("Examples:");
    for (const example of configuration.examples) {
      lines.push(`  ${example.description}: ${JSON.stringify(example.config)}`);
    }
  }
  if (configuration.inputs.length > 0) {
    lines.push("Other configuration inputs:");
    for (const input of configuration.inputs) {
      lines.push(`  ${input.path} (${input.role}) — ${input.description}`);
    }
  }
  lines.push(
    `Provider options exposed: ${configuration.providerOptions.exposed ? "yes" : "no"} — ${configuration.providerOptions.reason}`,
  );
  lines.push(`Machine-readable schema: repoatlas inspect-rule ${rule.id} --format json`);
  return lines.join("\n");
}

/** Adapter boundaries validate resolved parameters and interpolation data separately. */
export function validateRuleData(definition, value, field = "parametersSchema") {
  if (!["parametersSchema", "templateDataSchema"].includes(field)) throw new TypeError("Unknown rule data schema");
  const validate = dataValidatorFor(definition, field);
  if (!validate(value)) throw new TypeError(`${definition.code}.${field}: ${ajv.errorsText(validate.errors)}`);
  return value;
}

export { INSPECTION_API_VERSION };
