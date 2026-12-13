import { Ajv2020 } from "ajv/dist/2020.js";

import { getRuleCatalogGroup } from "#src/features/rules/domain/registry/catalog-groups.js";
import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import type { RuleCandidate, RuleDefinition, RuleRegistration, RuleRegistry, RuleSchema } from "#src/features/rules/domain/registry/model.types.js";
import { normalizeRuleContract } from "#src/features/rules/domain/registry/rule-contract.js";
import { controlSchema, createRuleInspection } from "#src/features/rules/domain/registry/static-inspection.js";
import type { RuleInspection } from "#src/features/rules/domain/registry/static-inspection.types.js";
import migration from "#src/features/rules/domain/rule-id-migration.json" with { type: "json" };

import type { ErrorObject, ValidateFunction } from "ajv";

const ruleIdMigration: Readonly<Record<string, readonly string[]>> = migration;
type RegistryInput = RuleRegistry<Partial<RuleCandidate>>;

export function collectRuleDefinitions<T>(registry: RuleRegistry<T>): RuleRegistration<T>[] {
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
// Many rules have the same schema. Share only compiled snapshots, never the
// mutable configuration, rule identity or the outcome of validation.
const compiledSchemas = new Map<string, ValidateFunction<unknown>>();
const MAX_COMPILED_SCHEMAS = 128;

function compiledValidator(schema: object) {
  const key = JSON.stringify(schema);
  const cached = compiledSchemas.get(key);
  if (cached) return cached;
  const snapshot = structuredClone(schema);
  const validate = ajv.compile<unknown>(snapshot);
  ajv.removeSchema(snapshot);
  if (compiledSchemas.size === MAX_COMPILED_SCHEMAS) {
    const oldest = compiledSchemas.keys().next();
    if (!oldest.done) compiledSchemas.delete(oldest.value);
  }
  compiledSchemas.set(key, validate);
  return validate;
}

function validatorFor(definition: RuleDefinition) {
  // Rule-specific titles and descriptions are only needed by inspection.
  return compiledValidator(controlSchema(definition, "<rule>"));
}

export function inspectRule(registry: RuleRegistry, ruleId: string): RuleInspection {
  if (typeof ruleId !== "string" || ruleId.trim() === "") {
    throw new TypeError("A non-empty MonoAtlas rule ID is required.");
  }
  const requestedId = ruleId.trim().toUpperCase();
  const match = collectRuleDefinitions(registry).find(
    ({ definition }) => definition.code?.toUpperCase() === requestedId,
  );
  if (!match) {
    if (ruleIdMigration[requestedId]) throw new TypeError(`Retired MonoAtlas rule ID "${requestedId}". Migrate its controls to: ${ruleIdMigration[requestedId].join(", ")}. See the atomic rule ID migration map.`);
    const available = collectRuleDefinitions(registry)
      .map(({ definition }) => definition.code)
      .filter(Boolean)
      .sort();
    throw new Error(
      `Unknown MonoAtlas rule ID "${ruleId}". Available IDs: ${available.join(", ")}`,
    );
  }

  return createRuleInspection(match);
}

function definitionForControl(registry: RuleRegistry, identifier: string) {
  const definitions = collectRuleDefinitions(registry).map(({ definition }) => definition);
  const definition = definitions.find(({ code }) => code === identifier);
  if (definition) return definition;
  const executorName = ["monoatlas-boundaries/dependencies", "monoatlas-boundaries/dependencies-warning"].includes(identifier) ? "boundaries/dependencies" : identifier;
  if (identifier === "local/state-selectors") throw new TypeError("Retired executor local/state-selectors. Use public MonoAtlas IDs: BOUNDARY-031, PURITY-001, PURITY-002.");
  const retiredStateExecutors: Record<string, string> = {
    "local/state-engine": "ARCH-028",
    "local/state-access": "ARCH-030",
    "local/ui-local-state": "ARCH-032",
  };
  const retiredRuleId = retiredStateExecutors[identifier];
  if (retiredRuleId && ruleIdMigration[retiredRuleId]) {
    throw new TypeError(`Retired executor ${identifier}. Migrate its controls to: ${ruleIdMigration[retiredRuleId].join(", ")}. See the atomic rule ID migration map.`);
  }
  const replacements = definitions.filter(({ executors }) => executors.some(({ rule }) => rule === executorName || identifier.startsWith("boundaries/") && rule.startsWith("boundaries/"))).map(({ code }) => code).sort();
  if (replacements.length) throw new TypeError(`rules.${identifier} is an executor name. Use public MonoAtlas IDs: ${replacements.join(", ")}. Configure native provider options in the provider configuration.`);
  if (ruleIdMigration[identifier]) throw new TypeError(`Retired MonoAtlas rule ID "${identifier}". Migrate its controls to: ${ruleIdMigration[identifier].join(", ")}. See the atomic rule ID migration map.`);
  throw new TypeError(`Unknown or retired MonoAtlas rule ID "${identifier}". Use an active public ID from matlas rules; consult the rule migration map for retired IDs.`);
}

function assertDefinition(definition: Partial<RuleCandidate>, location: string): asserts definition is Partial<RuleCandidate> & Pick<RuleDefinition, "code" | "configuration"> {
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
function assertCompleteDefinition(definition: Partial<RuleCandidate> & Pick<RuleDefinition, "code" | "configuration">, location: string): asserts definition is RuleDefinition {
  if (!/^[A-Z][A-Z0-9]*(?:-[A-Z][A-Z0-9]*)*-\d{3}$/.test(definition.code)) {
    throw new TypeError(`${location}.code must be an uppercase public rule ID ending in three digits`);
  }
  assertDescription(definition, location);
  assertContract(definition, location);
  // Revalidate objects received through extensions, including mutations after construction.
  defineMessage(definition);
}

function assertDescription(definition: Partial<RuleCandidate>, location: string): asserts definition is Pick<RuleDefinition, "summary" | "reason" | "fix"> {
  for (const field of ["summary", "reason", "fix"] as const) {
    if (typeof definition[field] !== "string" || !definition[field].trim()) {
      throw new TypeError(`${location}.${field} must be a non-empty string describing the requirement, rationale or repair`);
    }
  }
}

function assertContract(definition: Partial<RuleCandidate> & Pick<RuleDefinition, "configuration">, location: string): void {
  for (const field of ["kind", "family", "subject", "certainty", "defaultSeverity", "templateDataSchema", "parametersSchema"] as const) {
    if (definition[field] === undefined || definition[field] === null) {
      throw new TypeError(`${location}.${field} must declare the public rule contract`);
    }
  }
  for (const field of ["architecture", "examples", "providerOptions"] as const) {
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
}

export function validateRuleRegistry(registry: RegistryInput): RuleRegistry {
  assertRegistry(registry);
  return registry;
}

function assertRegistry(registry: RegistryInput): asserts registry is RuleRegistry {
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
  const ids = new Map<string, string>();
  for (const { category, name, definition } of collectRuleDefinitions(registry)) {
    const location = `registry.${category}.${name}`;
    assertDefinition(definition, location);
    if (ruleIdMigration[definition.code] || definition.code.startsWith("ARCH-")) {
      const successors = ruleIdMigration[definition.code];
      throw new TypeError(`${location} declares retired MonoAtlas rule ID "${definition.code}". ${successors ? `Use: ${successors.join(", ")}. ` : ""}See the atomic rule ID migration map.`);
    }
    assertCompleteDefinition(definition, location);
    normalizeRuleContract(definition, [definition.diagnosticSummary ?? definition.summary, definition.reason, ...definition.details, definition.fix]);
    compiledValidator(definition.parametersSchema);
    compiledValidator(definition.templateDataSchema);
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
}

export function mergeRuleRegistries(baseInput: RegistryInput, extensionInput: RegistryInput = {}): RuleRegistry {
  const base = validateRuleRegistry(baseInput);
  const extension = validateRuleRegistry(extensionInput);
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

function validationMessage(ruleId: string, errors: readonly ErrorObject<string, Record<string, unknown>>[]) {
  return errors
    .map((error) => {
      const path = error.instancePath
        ? error.instancePath.replaceAll("/", ".")
        : "";
      const additional = typeof error.params?.additionalProperty === "string" && error.params.additionalProperty
        ? ` (${error.params.additionalProperty})`
        : "";
      return `rules.${ruleId}${path} ${error.message}${additional}`;
    })
    .join("; ");
}

/** Validate configured built-in controls against the same schema exposed by CLI. */
export function validateRuleConfiguration(registry: RuleRegistry, ruleControls: Readonly<Record<string, unknown>> = {}): Readonly<Record<string, unknown>> {
  for (const [identifier, value] of Object.entries(ruleControls)) {
    const definition = definitionForControl(registry, identifier);

    const validate = validatorFor(definition);
    if (!validate(value)) {
      throw new TypeError(validationMessage(identifier, validate.errors ?? []));
    }
  }
  return ruleControls;
}

function describeOption(name: string, schema: RuleSchema) {
  const type = schema.type ?? "any";
  const defaultValue = Object.hasOwn(schema, "default")
    ? `; default: ${JSON.stringify(schema.default)}`
    : schema["x-defaultFrom"]
      ? `; default from: ${schema["x-defaultFrom"]}`
      : "";
  return `  ${name} (${String(type)}${defaultValue}) — ${schema.description ?? "No description."}`;
}

export function formatRuleInspection(inspection: RuleInspection): string {
  const { rule, configuration } = inspection;
  const group = getRuleCatalogGroup(rule.category, { code: rule.id, family: rule.family });
  const objectVariant = configuration.schema.oneOf.find(
    (variant) => variant.type === "object",
  );
  if (!objectVariant) throw new TypeError("Missing object control schema");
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
  lines.push(`Machine-readable schema: matlas inspect-rule ${rule.id} --format json`);
  return lines.join("\n");
}

type RuleDataSchema = "parametersSchema" | "templateDataSchema";
type RuleDataArguments<T> =
  | [definition: Pick<RuleDefinition, "code" | "parametersSchema">, value: T, field?: "parametersSchema"]
  | [definition: Pick<RuleDefinition, "code" | "templateDataSchema">, value: T, field: "templateDataSchema"]
  | [definition: Pick<RuleDefinition, "code" | RuleDataSchema>, value: T, field: RuleDataSchema];

/** Adapter boundaries validate resolved parameters and interpolation data separately. */
export function validateRuleData<T>(...args: RuleDataArguments<T>): T {
  const [definition, value, field = "parametersSchema"] = args;
  if (!["parametersSchema", "templateDataSchema"].includes(field)) throw new TypeError("Unknown rule data schema");
  const schema = args[2] === "templateDataSchema" ? args[0].templateDataSchema : args[0].parametersSchema;
  const validate = compiledValidator(schema);
  if (!validate(value)) throw new TypeError(`${definition.code}.${field}: ${ajv.errorsText(validate.errors)}`);
  return value;
}
