import { getRuleCatalogGroup, lintMessageRegistry } from "@repoatlas/analyzer/registry";

import type { RegistryRow } from "@web/features/registry/domain/registry.types.js";

const DIRECTORY_LABELS: Record<string, string> = {
  architecture: "Architecture",
  project: "Project",
  quality: "Quality",
  "relative-imports": "Relative imports",
  types: "Types",
  typescript: "TypeScript",
  tests: "Tests",
  xstate: "XState",
};

type RuleSeverity = RegistryRow["configuration"]["defaults"]["severity"];
type CheckerCertainty = RegistryRow["certainty"];
type RegistryExecutor = RegistryRow["executors"][number];
type RegistryOptionSchema = RegistryRow["configuration"]["options"][string];
type RegistryConfigurationInput = RegistryRow["configuration"]["inputs"][number];
type RegistryConfigurationExample = RegistryRow["configuration"]["examples"][number];
type RegistryArchitectureMapping = RegistryRow["configuration"]["architecture"];

const DEFAULT_ARCHITECTURE_REASON =
  "No architecture effects are mapped yet; missing metadata does not mean this rule is independent of architecture decisions.";

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function humanizeIdentifier(value: string): string {
  return value
    .replaceAll(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replaceAll(/[-_]+/g, " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

function getPrefix(code: string | undefined, fallback: string): string {
  return code?.split("-")[0] ?? fallback.toUpperCase();
}

function toDirectoryName(value: string): string {
  return value.replaceAll(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

function normalizeExecutors(value: unknown): RegistryExecutor[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((executor): RegistryExecutor[] => {
    if (!isRecord(executor)) return [];
    const provider = asString(executor.provider);
    const integration = asString(executor.integration);
    const rule = asString(executor.rule);
    const file = asString(executor.file);
    if (!provider || !integration || !rule) return [];
    return [{ provider, integration, rule, ...(file ? { file } : {}) }];
  });
}

function normalizeOptions(value: unknown): Record<string, RegistryOptionSchema> {
  if (!isRecord(value)) return {};

  return Object.fromEntries(
    Object.entries(value).flatMap(([name, schema]): [string, RegistryOptionSchema][] => {
      if (!isRecord(schema)) return [];
      const option: RegistryOptionSchema = {};
      if (typeof schema.description === "string") option.description = schema.description;
      if (typeof schema.type === "string") option.type = schema.type;
      else if (Array.isArray(schema.type)) {
        option.type = schema.type.filter((item): item is string => typeof item === "string");
      }
      if (Array.isArray(schema.enum)) {
        const enumValues: unknown[] = [];
        for (const item of schema.enum) enumValues.push(item);
        option.enum = enumValues;
      }
      if (Object.hasOwn(schema, "default")) option.default = schema.default;
      if (typeof schema["x-defaultFrom"] === "string") {
        option["x-defaultFrom"] = schema["x-defaultFrom"];
      }
      return [[name, option]];
    }),
  );
}

function normalizeInputs(value: unknown): RegistryConfigurationInput[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((input): RegistryConfigurationInput[] => {
    if (!isRecord(input)) return [];
    const path = asString(input.path);
    const role = asString(input.role);
    const description = asString(input.description);
    return path && role && description ? [{ path, role, description }] : [];
  });
}

function normalizeExamples(value: unknown): RegistryConfigurationExample[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((example): RegistryConfigurationExample[] => {
    if (!isRecord(example) || !isRecord(example.config)) return [];
    const description = asString(example.description);
    return description ? [{ description, config: example.config }] : [];
  });
}

function normalizeArchitectureMapping(value: unknown): RegistryArchitectureMapping {
  if (!isRecord(value)) return { status: "unmapped", effects: [], reason: DEFAULT_ARCHITECTURE_REASON };
  const effects = stringArray(value.effects).map((effect) => effect.trim()).filter(Boolean);
  const status = value.status === "declared" && effects.length > 0 ? "declared" : "unmapped";
  return {
    status,
    effects: status === "declared" ? [...new Set(effects)] : [],
    reason: asString(value.reason, DEFAULT_ARCHITECTURE_REASON),
  };
}

function getExecutorText(executors: readonly RegistryExecutor[]): string {
  return executors
    .map((executor) => [executor.provider, executor.integration].filter(Boolean).join(" · "))
    .join(" | ");
}

function getSeverity(value: unknown): RuleSeverity {
  if (value === "info" || value === "warning" || value === "error") return value;
  return "error";
}

function getCertainty(value: unknown): CheckerCertainty {
  switch (value) {
    case "static-approximation":
    case "heuristic":
    case "runtime-measurement":
    case "external-state":
    case "semantic-review":
    case "deterministic":
      return value;
    default:
      return "deterministic";
  }
}

export function getRegistryRows(registry: unknown = lintMessageRegistry): RegistryRow[] {
  if (!isRecord(registry)) {
    throw new TypeError("The rule registry must be an object keyed by category.");
  }

  return Object.entries(registry).flatMap(([registryCategory, rawMessages], directoryOrder) => {
    if (!isRecord(rawMessages)) return [];
    const directory = toDirectoryName(registryCategory);
    const directoryLabel = DIRECTORY_LABELS[directory] ?? humanizeIdentifier(registryCategory);

    return Object.entries(rawMessages).map(([name, rawDefinition]): RegistryRow => {
      const definition = isRecord(rawDefinition) ? rawDefinition : {};
      const rawCode = asString(definition.code);
      const code = rawCode || "—";
      const prefix = getPrefix(rawCode || undefined, registryCategory);
      const executors = normalizeExecutors(definition.executors);
      const files = [...new Set(executors.flatMap((executor) => executor.file ? [executor.file] : []))];
      const rules = [...new Set(executors.map((executor) => executor.rule))];
      const rawConfiguration = isRecord(definition.configuration) ? definition.configuration : {};
      const rawOptionsSchema = isRecord(rawConfiguration.optionsSchema)
        ? rawConfiguration.optionsSchema
        : {};
      const configurationCode = String(definition.code);
      const tags = stringArray(definition.tags);
      const rawMessage = asString(definition.message);
      const summary = asString(definition.summary).trim();
      const capability = asString(definition.capability);
      const certainty = getCertainty(definition.certainty);
      const kind = definition.kind === "project-validation" ? "project-validation" : "rule";
      const family = asString(definition.family, "Unspecified");
      const subject = asString(definition.subject, "Unspecified");
      const group = getRuleCatalogGroup(registryCategory, { code: rawCode, family });

      return {
        id: rawCode || `${prefix}-${name}`,
        code,
        kind,
        family,
        subject,
        name,
        prefix,
        category: directoryLabel,
        registryCategory,
        directory,
        directoryLabel,
        directoryOrder,
        subcategory: group && { ...group, id: `${directory}/${group.id}` },
        summary: summary && !summary.includes("{{") ? summary : code,
        message: rawMessage,
        capability,
        certainty,
        tags,
        packageRule: tags.includes("packages"),
        metadataText: [kind, family, subject, capability, certainty, ...tags].filter(Boolean).join(" | "),
        reason: asString(definition.reason),
        details: stringArray(definition.details),
        fix: asString(definition.fix),
        executors,
        executorText: getExecutorText(executors),
        files,
        fileText: files.join(" | "),
        rules,
        ruleText: rules.join(" | "),
        configuration: {
          path: `rules.${configurationCode}`,
          architecture: normalizeArchitectureMapping(rawConfiguration.architecture),
          defaults: {
            enabled: true,
            severity: getSeverity(definition.defaultSeverity),
            exceptions: [],
          },
          options: normalizeOptions(rawOptionsSchema.properties),
          inputs: normalizeInputs(rawConfiguration.inputs),
          examples: normalizeExamples(rawConfiguration.examples),
        },
      };
    });
  });
}
