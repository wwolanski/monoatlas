import { LINT_RULE_EXECUTOR_INTEGRATIONS } from "#src/features/architecture/domain/lint-executor.js";
import { normalizeRuleContract } from "#src/features/rules/domain/registry/rule-contract.js";

export const CHECKER_CERTAINTIES = Object.freeze([
  "deterministic",
  "static-approximation",
  "heuristic",
  "runtime-measurement",
  "external-state",
  "semantic-review",
]);

export const EXECUTOR_INTEGRATIONS = Object.freeze([
  ...LINT_RULE_EXECUTOR_INTEGRATIONS,
  "repository-check",
  "cli",
  "library",
  "native",
]);

const CHECKER_CERTAINTY_SET = new Set(CHECKER_CERTAINTIES);
const EXECUTOR_INTEGRATION_SET = new Set(EXECUTOR_INTEGRATIONS);
const MESSAGE_SEVERITIES = new Set(["info", "warning", "error"]);
const JSON_SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema";
const DEFAULT_ARCHITECTURE_REASON =
  "No architecture effects are mapped yet; missing metadata does not mean this rule is independent of architecture decisions.";
const CONFIGURATION_KEYS = new Set([
  "architecture",
  "optionsSchema",
  "examples",
  "inputs",
  "providerOptions",
]);

/** @typedef {import("#src/features/rules/domain/registry/model.js").RuleArchitectureMapping} RuleArchitectureMapping */

function nonEmptyString(value) {
  return typeof value === "string" && value.trim() !== "";
}

/** @returns {RuleArchitectureMapping} */
export function normalizeRuleArchitectureMapping(mapping) {
  if (mapping === undefined) {
    return { status: "unmapped", effects: [], reason: DEFAULT_ARCHITECTURE_REASON };
  }
  if (!mapping || typeof mapping !== "object" || Array.isArray(mapping)) {
    throw new TypeError("configuration.architecture must be an object");
  }
  const allowedKeys = new Set(["status", "effects", "reason"]);
  for (const key of Object.keys(mapping)) {
    if (!allowedKeys.has(key)) {
      throw new TypeError(`configuration.architecture has unknown key "${key}"`);
    }
  }
  if (mapping.status !== "unmapped" && mapping.status !== "declared") {
    throw new TypeError('configuration.architecture.status must be "unmapped" or "declared"');
  }
  if (!Array.isArray(mapping.effects) || mapping.effects.some((effect) => !nonEmptyString(effect))) {
    throw new TypeError("configuration.architecture.effects must be an array of non-empty strings");
  }
  const effects = mapping.effects.map((effect) => effect.trim());
  if (new Set(effects).size !== effects.length) {
    throw new TypeError("configuration.architecture.effects must contain unique IDs");
  }
  if (mapping.status === "declared" && effects.length === 0) {
    throw new TypeError("configuration.architecture.effects must not be empty when status is declared");
  }
  if (mapping.status === "unmapped" && effects.length > 0) {
    throw new TypeError("configuration.architecture.effects must be empty when status is unmapped");
  }
  if (!nonEmptyString(mapping.reason)) {
    throw new TypeError("configuration.architecture.reason must be a non-empty string");
  }
  return { status: mapping.status, effects, reason: mapping.reason.trim() };
}

function normalizeExecutors(executors = []) {
  if (!Array.isArray(executors)) {
    throw new TypeError("executors must be an array");
  }

  return executors.map((executor, index) => {
    if (!executor || typeof executor !== "object" || Array.isArray(executor)) {
      throw new TypeError(`executors[${index}] must be an object`);
    }
    if (Object.hasOwn(executor, "kind") || Object.hasOwn(executor, "plugin")) {
      throw new TypeError(
        `executors[${index}] must use provider and integration instead of kind or plugin`,
      );
    }
    if (!nonEmptyString(executor.provider)) {
      throw new TypeError(`executors[${index}].provider must be a non-empty string`);
    }
    if (!EXECUTOR_INTEGRATION_SET.has(executor.integration)) {
      throw new TypeError(
        `executors[${index}].integration must be one of: ${EXECUTOR_INTEGRATIONS.join(", ")}`,
      );
    }
    if (!nonEmptyString(executor.rule)) {
      throw new TypeError(`executors[${index}].rule must be a non-empty string`);
    }
    if (executor.file !== undefined && !nonEmptyString(executor.file)) {
      throw new TypeError(`executors[${index}].file must be a non-empty string`);
    }
    if (executor.messageIds !== undefined && (!Array.isArray(executor.messageIds) || executor.messageIds.length === 0 || executor.messageIds.some((id) => !nonEmptyString(id)) || new Set(executor.messageIds).size !== executor.messageIds.length)) {
      throw new TypeError(`executors[${index}].messageIds must contain unique non-empty strings`);
    }
    return { ...executor, ...(executor.messageIds ? { messageIds: [...executor.messageIds] } : {}) };
  });
}

function normalizeConfiguration(configuration = {}) {
  if (
    configuration === null ||
    typeof configuration !== "object" ||
    Array.isArray(configuration)
  ) {
    throw new TypeError("configuration must be an object");
  }
  for (const key of Object.keys(configuration)) {
    if (!CONFIGURATION_KEYS.has(key)) {
      throw new TypeError(`configuration has unknown key "${key}"`);
    }
  }

  const architecture = normalizeRuleArchitectureMapping(configuration.architecture);

  const optionsSchema = configuration.optionsSchema ?? {
    type: "object",
    properties: {},
    additionalProperties: false,
  };
  if (
    optionsSchema === null ||
    typeof optionsSchema !== "object" ||
    Array.isArray(optionsSchema) ||
    optionsSchema.type !== "object"
  ) {
    throw new TypeError("configuration.optionsSchema must be an object JSON Schema");
  }

  const examples = configuration.examples ?? [];
  if (!Array.isArray(examples)) {
    throw new TypeError("configuration.examples must be an array");
  }

  const inputs = configuration.inputs ?? [];
  if (!Array.isArray(inputs)) {
    throw new TypeError("configuration.inputs must be an array");
  }
  for (const [index, input] of inputs.entries()) {
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      !nonEmptyString(input.path) ||
      !nonEmptyString(input.role) ||
      !nonEmptyString(input.description)
    ) {
      throw new TypeError(
        `configuration.inputs[${index}] must contain path, role, and description strings`,
      );
    }
  }

  const providerOptions = configuration.providerOptions ?? {
    exposed: false,
    reason:
      "Provider-specific options are owned by MonoAtlas; only optionsSchema is public configuration.",
  };
  if (
    !providerOptions ||
    typeof providerOptions !== "object" ||
    Array.isArray(providerOptions) ||
    typeof providerOptions.exposed !== "boolean" ||
    !nonEmptyString(providerOptions.reason)
  ) {
    throw new TypeError(
      "configuration.providerOptions must contain exposed:boolean and reason:string",
    );
  }
  for (const [index, example] of examples.entries()) {
    if (
      !example ||
      typeof example !== "object" ||
      Array.isArray(example) ||
      !nonEmptyString(example.description) ||
      !Object.hasOwn(example, "config") ||
      !example.config ||
      typeof example.config !== "object" ||
      Array.isArray(example.config)
    ) {
      throw new TypeError(
        `configuration.examples[${index}] must contain a description and config object`,
      );
    }
  }

  return {
    architecture,
    optionsSchema: {
      $schema: JSON_SCHEMA_DIALECT,
      default: {},
      ...optionsSchema,
    },
    examples: examples.map((example) => ({
      description: example.description,
      config: { ...example.config },
    })),
    inputs: inputs.map((input) => ({ ...input })),
    providerOptions: { ...providerOptions },
  };
}

export function withConfigurationInputs(definition, inputs) {
  return {
    ...definition,
    configuration: normalizeConfiguration({
      ...definition.configuration,
      inputs,
    }),
  };
}

export function defineMessage({
  code,
  summary,
  diagnosticSummary = summary,
  reason,
  details = [],
  fix,
  executors,
  capability = null,
  certainty = "deterministic",
  provider = null,
  tags,
  defaultSeverity = "error",
  configuration,
  kind,
  family,
  subject,
  templateDataSchema,
  parametersSchema,
}) {
  const normalizedExecutors = normalizeExecutors(executors);
  const normalizedConfiguration = normalizeConfiguration(configuration);

  if (!CHECKER_CERTAINTY_SET.has(certainty)) {
    throw new TypeError(
      `certainty must be one of: ${CHECKER_CERTAINTIES.join(", ")}`,
    );
  }

  if (capability !== null && typeof capability !== "string") {
    throw new TypeError("capability must be a string or null");
  }

  if (provider !== null && typeof provider !== "string") {
    throw new TypeError("provider must be a string or null");
  }

  const executorProviders = [
    ...new Set(normalizedExecutors.map((executor) => executor.provider)),
  ];
  const resolvedProvider =
    provider ?? (executorProviders.length === 1 ? executorProviders[0] : null);
  if (
    provider !== null &&
    executorProviders.length === 1 &&
    provider !== executorProviders[0]
  ) {
    throw new TypeError(
      `provider must match the executor provider "${executorProviders[0]}"`,
    );
  }

  if (tags !== undefined && !Array.isArray(tags)) {
    throw new TypeError("tags must be an array of strings");
  }

  if (!MESSAGE_SEVERITIES.has(defaultSeverity)) {
    throw new TypeError("defaultSeverity must be info, warning, or error");
  }

  const normalizedTags = [
    certainty,
    ...(tags ?? []),
  ];
  if (normalizedTags.some((tag) => typeof tag !== "string" || tag === "")) {
    throw new TypeError("tags must be an array of non-empty strings");
  }

  const normalizedDetails = [...details];
  if (diagnosticSummary !== summary && (typeof diagnosticSummary !== "string" || !diagnosticSummary.trim())) {
    throw new TypeError("diagnosticSummary must be a non-empty string");
  }
  const lines = [code ? `${code}: ${diagnosticSummary}` : diagnosticSummary];
  if (reason) lines.push(`Reason: ${reason}`);
  lines.push(...normalizedDetails);
  if (fix) lines.push(`Fix: ${fix}`);

  return {
    ...normalizeRuleContract({ code, kind, family, subject, templateDataSchema, parametersSchema }, [diagnosticSummary, reason, ...normalizedDetails, fix]),
    code: code ?? null,
    summary,
    ...(diagnosticSummary !== summary ? { diagnosticSummary } : {}),
    reason: reason ?? null,
    details: normalizedDetails,
    fix: fix ?? null,
    message: lines.join("\n"),
    executors: normalizedExecutors,
    capability,
    certainty,
    provider: resolvedProvider,
    tags: [...new Set(normalizedTags)],
    defaultSeverity,
    configuration: normalizedConfiguration,
  };
}
