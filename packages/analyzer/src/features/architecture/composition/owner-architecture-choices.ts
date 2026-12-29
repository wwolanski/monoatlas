import { httpDecisionIdByField, httpDecisionKeys } from "#src/features/architecture/domain/architecture-choice-ids.js";
import { packageDecisionKeys, packageExtensionKeys, serverExtensionKeys } from "#src/features/architecture/domain/architecture-choice-ids.js";
import { expandArchitectureDefaults, isArchitectureDefaultsConfig } from "#src/features/architecture/domain/architecture-defaults.js";
import type { ArchitectureDefaultsOwner, ResolvedArchitectureChoice } from "#src/features/architecture/domain/architecture-defaults.types.js";
import { getHttpRuntimeOptionsDefinition } from "#src/features/architecture/domain/http-runtime-options.js";
import type { ExplicitArchitecture } from "#src/features/architecture/domain/model.types.js";
import { authoredConfigurationPath, authoredHttpArchitecture, hasAuthoredArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import type { FastifyRuntimeOptions, OwnerArchitectureChoice, OwnerArchitectureChoiceProjection, OwnerHttpRuntimeOptionId, OwnerHttpRuntimeOptionsDefinition, RepositoryModel, RepositoryOwner, ResolvedRepositoryApplication, ServerArchitectureConfig } from "#src/features/architecture/domain/repository-model.types.js";
import { configurationSourceAt, type ConfigurationMount } from "#src/features/configuration/sources.js";

type ChoiceInput = Pick<OwnerArchitectureChoice, "kind" | "id" | "value" | "owner" | "enabled"> & {
  keys: readonly string[];
  authored: boolean;
  sourceConfig: unknown;
  declared?: boolean;
};

function projection(owner: RepositoryOwner, choices: OwnerArchitectureChoice[]): OwnerArchitectureChoiceProjection {
  return { apiVersion: "monoatlas.owner-architecture-choices/v1", owner, choices };
}

function valueAt(source: unknown, keys: readonly string[]) {
  let current = source;
  for (const key of keys) {
    if (!current || typeof current !== "object" || !Object.hasOwn(current, key)) return { present: false, value: undefined };
    current = (current as Record<string, unknown>)[key];
  }
  return { present: true, value: current };
}

function addChoice(choices: OwnerArchitectureChoice[], { kind, id, value, owner, keys, authored, sourceConfig, declared = true, enabled }: ChoiceInput) {
  const canonicalKeys = authoredConfigurationPath(keys);
  const sourceKeys = authored ? canonicalKeys : keys;
  const sourceValue = valueAt(sourceConfig, sourceKeys);
  choices.push({ kind, id, value: value === undefined ? null : structuredClone(value), owner, path: canonicalKeys.join("."),
    source: { kind: "repository-configuration", path: sourceKeys.join("."), declared: sourceValue.present || declared },
    ...(kind === "extension" ? { enabled: enabled ?? (typeof value === "boolean" ? value : value !== null && value !== undefined) } : {}),
  });
}

function clientChoices(app: ResolvedRepositoryApplication & { architecture: ExplicitArchitecture }, authored: boolean, sourceConfig: unknown) {
  const choices: OwnerArchitectureChoice[] = [];
  const owner = app.owner;
  const base = ["applications", app.id, "architecture"];
  if (app.namedExports !== undefined) addChoice(choices, { kind: "decision", id: "named-exports", value: app.namedExports,
    owner, keys: ["applications", app.id, "namedExports"], authored, sourceConfig });
  const decisions = { ...(app.architecture.decisions ?? {}), transport: app.transport ?? app.architecture.decisions?.transport ?? null };
  for (const [id, value] of Object.entries(decisions)) {
    const keys = id === "transport" && app.transport !== undefined
      ? ["applications", app.id, "transport"] : [...base, "decisions", id];
    addChoice(choices, { kind: "decision", id, value, owner, keys, authored, sourceConfig,
      declared: id === "transport" ? app.transport !== undefined || app.architecture.decisions?.transport !== undefined
        : Object.hasOwn(app.architecture.decisions ?? {}, id) });
  }
  for (const [id, value] of Object.entries(app.architecture.extensions ?? {})) {
    addChoice(choices, { kind: "extension", id, value, owner, keys: [...base, "extensions", id], authored, sourceConfig,
      declared: Object.hasOwn(app.architecture.extensions ?? {}, id) });
  }
  for (const unit of app.units ?? []) {
    const unitArchitecture = app.architecture.features?.[unit.id] ?? {};
    for (const [kind, field] of [["decision", "decisions"], ["extension", "extensions"], ["preset", "presets"]] as const) {
      for (const [id, value] of Object.entries(unitArchitecture[field] ?? {})) {
        addChoice(choices, { kind, id, value, owner: unit.owner,
          keys: [...base, "features", unit.id, field, id], authored, sourceConfig,
          declared: Object.hasOwn(unitArchitecture[field] ?? {}, id) });
      }
    }
  }
  return projection(owner, choices);
}

function serverChoices(app: ResolvedRepositoryApplication & { architecture: ServerArchitectureConfig }, authored: boolean, sourceConfig: unknown) {
  const choices: OwnerArchitectureChoice[] = [];
  const owner = app.owner;
  const base = ["applications", app.id, "architecture"];
  if (app.namedExports !== undefined) addChoice(choices, { kind: "decision", id: "named-exports", value: app.namedExports,
    owner, keys: ["applications", app.id, "namedExports"], authored, sourceConfig });
  for (const [id, legacyId] of Object.entries(serverExtensionKeys)) {
    const value = legacyId === "fastify"
      ? app.architecture[legacyId] ? authoredHttpArchitecture(app.architecture[legacyId]) : null
      : app.architecture[legacyId] ?? null;
    const declared = app.architecture[legacyId] !== undefined;
    const enabled = id === "logging" ? app.architecture.logging?.requests === true : value !== null && value !== undefined;
    addChoice(choices, { kind: "extension", id, value, owner,
      keys: [...base, legacyId], authored, sourceConfig, declared: authored || declared, enabled });
  }
  if (app.architecture.fastify) {
    for (const [id, legacyId] of Object.entries(httpDecisionKeys)) {
      const value = app.architecture.fastify.options?.[legacyId] ?? null;
      addChoice(choices, { kind: "decision", id, value, owner,
        keys: [...base, "fastify", "options", legacyId], authored, sourceConfig,
        declared: Object.hasOwn(app.architecture.fastify.options ?? {}, legacyId) });
    }
    addChoice(choices, { kind: "decision", id: "openapi-import", value: app.architecture.fastify.openapi ?? null, owner,
      keys: [...base, "fastify", "openapi"], authored, sourceConfig, declared: authored || app.architecture.fastify.openapi !== undefined });
  }
  for (const unit of app.units ?? []) {
    const module: Partial<ServerArchitectureConfig["modules"][string]> = app.architecture.modules[unit.id] ?? {};
    addChoice(choices, { kind: "extension", id: "ports-and-adapters", value: module.portsAndAdapters ?? null,
      owner: unit.owner, keys: [...base, "modules", unit.id, "portsAndAdapters"], authored, sourceConfig,
      declared: Object.hasOwn(module, "portsAndAdapters") });
    addChoice(choices, { kind: "decision", id: "ports-and-adapters-layout", value: module.portsAndAdaptersLayout ?? null,
      owner: unit.owner, keys: [...base, "modules", unit.id, "portsAndAdaptersLayout"], authored, sourceConfig,
      declared: Object.hasOwn(module, "portsAndAdaptersLayout") });
    if (module.portable) addChoice(choices, { kind: "decision", id: "portable", value: module.portable,
      owner: unit.owner, keys: [...base, "modules", unit.id, "portable"], authored, sourceConfig });
    addChoice(choices, { kind: "decision", id: "storage", value: module.storage ?? null,
      owner: unit.owner, keys: [...base, "modules", unit.id, "storage"], authored, sourceConfig,
      declared: Object.hasOwn(module, "storage") });
    if (module.plannedStorage !== undefined) addChoice(choices, { kind: "decision", id: "planned-storage", value: module.plannedStorage,
      owner: unit.owner, keys: [...base, "modules", unit.id, "plannedStorage"], authored, sourceConfig });
    if (module.storageBinding !== undefined) addChoice(choices, { kind: "decision", id: "storage-binding", value: module.storageBinding,
      owner: unit.owner, keys: [...base, "modules", unit.id, "storageBinding"], authored, sourceConfig });
  }
  return projection(owner, choices);
}

function packageChoices(pkg: RepositoryModel["packages"][number], authored: boolean, sourceConfig: unknown) {
  const choices: OwnerArchitectureChoice[] = [];
  const owner = pkg.owner as Extract<RepositoryOwner, { kind: "package" }>;
  const base = ["packages", pkg.id];
  for (const [id, legacyId] of Object.entries(packageExtensionKeys)) {
    // Older authored package policies predate this optional capability. Keep
    // their effective choice explicit in inspection without claiming it was
    // authored in the configuration.
    const value = id === "ports-and-adapters" ? pkg.policy[legacyId] ?? false : pkg.policy[legacyId];
    addChoice(choices, { kind: "extension", id, value, owner, keys: [...base, "policy", legacyId], authored, sourceConfig,
      declared: Object.hasOwn(pkg.policy, legacyId) });
  }
  for (const [id, legacyId] of Object.entries(packageDecisionKeys)) {
    const value = id === "ports-and-adapters-layout" ? pkg.policy[legacyId] ?? null : pkg.policy[legacyId];
    addChoice(choices, { kind: "decision", id, value, owner, keys: [...base, "policy", legacyId], authored, sourceConfig,
      declared: Object.hasOwn(pkg.policy, legacyId) });
  }
  for (const field of ["facade", "portable"] as const) {
    if (pkg.policy[field] != null) addChoice(choices, { kind: "decision", id: field, value: pkg.policy[field],
      owner, keys: [...base, "policy", field], authored, sourceConfig });
  }
  for (const [feature, item] of Object.entries(pkg.policy.features ?? {})) {
    const keys = [...base, "policy", "features", feature];
    addChoice(choices, { kind: "extension", id: "ports-and-adapters", value: item.portsAndAdapters,
      owner: { ...owner, feature }, keys: [...keys, "portsAndAdapters"], authored, sourceConfig });
    addChoice(choices, { kind: "decision", id: "ports-and-adapters-layout", value: item.portsAndAdaptersLayout,
      owner: { ...owner, feature }, keys: [...keys, "portsAndAdaptersLayout"], authored, sourceConfig });
    if (item.portable) addChoice(choices, { kind: "decision", id: "portable", value: item.portable,
      owner: { ...owner, feature }, keys: [...keys, "portable"], authored, sourceConfig });
    if (item.publicEntries) addChoice(choices, { kind: "decision", id: "public-entries", value: item.publicEntries,
      owner: { ...owner, feature }, keys: [...keys, "publicEntries"], authored, sourceConfig });
  }
  addChoice(choices, { kind: "decision", id: "contract", value: pkg.contract ?? null, owner,
    keys: [...base, "contract"], authored, sourceConfig, declared: authored || pkg.contract !== undefined });
  return projection(owner, choices);
}

function authoredSources(result: OwnerArchitectureChoiceProjection, declaration: ArchitectureDefaultsOwner | undefined,
  mounts: readonly ConfigurationMount[]): OwnerArchitectureChoiceProjection {
  if (!declaration) return result;
  const seen = new Set<ResolvedArchitectureChoice>();
  function enrich(choice: OwnerArchitectureChoice, row: ResolvedArchitectureChoice): OwnerArchitectureChoice {
    seen.add(row);
    const keys = row.source?.keys ?? row.editKeys;
    return {
      ...choice, value: row.value, active: row.active, blockedBy: row.blockedBy,
      ...(choice.kind === "extension" ? { enabled: row.active } : {}),
      path: row.editKeys.join("."), edit: { ...configurationSourceAt(row.editKeys, mounts), logicalKeys: row.editKeys },
      source: { kind: "repository-configuration", path: keys.join("."), declared: row.source !== null,
        ...configurationSourceAt(keys, mounts),
        ...(row.source ? { level: row.source.level, ...(row.source.preset ? { preset: row.source.preset } : {}) } : {}),
      },
    };
  }
  const choices = result.choices.map((choice) => {
    const unit = choice.owner.kind === "business-unit" ? choice.owner.unitId : choice.owner.kind === "package" ? choice.owner.feature : undefined;
    const rows = unit ? declaration.units[unit] ?? [] : [...declaration.choices, ...(declaration.template ?? [])];
    const row = rows.find((row) => row.id === choice.id && (row.kind === "decisions" ? "decision" : "extension") === choice.kind);
    if (row) return enrich(choice, row);
    // Nested choices such as Fastify options keep their parameter path. If
    // HTTP itself is inherited, move the source prefix to the winning object.
    const host = rows.find((row) => row.kind === "extensions" && choice.path.startsWith(row.editKeys.join(".") + "."));
    const editKeys = choice.path.split(".");
    const sourceKeys = host?.source?.keys ? [...host.source.keys, ...editKeys.slice(host.editKeys.length)] : editKeys;
    return { ...choice, edit: { ...configurationSourceAt(editKeys, mounts), logicalKeys: editKeys },
      source: { ...choice.source, path: sourceKeys.join("."), ...configurationSourceAt(sourceKeys, mounts),
        ...(host?.source ? { level: host.source.level } : { level: unit ? "unit" as const : "owner" as const }) } };
  });
  function add(owner: RepositoryOwner, rows: readonly ResolvedArchitectureChoice[]) {
    for (const row of rows) if (!seen.has(row)) {
      choices.push(enrich({ owner, id: row.id, kind: row.kind === "decisions" ? "decision" : "extension",
        path: "", source: { kind: "repository-configuration", path: "", declared: false }, value: row.value }, row));
    }
  }
  add(result.owner, [...declaration.choices, ...(declaration.template ?? [])]);
  for (const [unit, rows] of Object.entries(declaration.units)) {
    const owner = result.owner;
    if (owner.kind === "application") add({ kind: "business-unit", applicationId: owner.applicationId, workspaceId: owner.workspaceId, unitId: unit }, rows);
    if (owner.kind === "package") add({ ...owner, feature: unit }, rows);
  }
  return { ...result, choices };
}

/** Project each resolved profile's active declarations into one qualified public choice model. */
export function projectOwnerArchitectureChoices({ applications = [], packages = [], config, authored = hasAuthoredArchitecture(config), mounts = [] }:
  Partial<Pick<RepositoryModel, "applications" | "packages">> & { config?: unknown; authored?: boolean; mounts?: readonly ConfigurationMount[] } = {}):
  { applications: OwnerArchitectureChoiceProjection[]; packages: OwnerArchitectureChoiceProjection[] } {
  const defaults = isArchitectureDefaultsConfig(config) ? expandArchitectureDefaults(config).provenance : undefined;
  return {
    applications: applications.map((app) => authoredSources(app.profile?.id === "node-server"
      ? serverChoices(app as Parameters<typeof serverChoices>[0], authored, config)
      : clientChoices(app as Parameters<typeof clientChoices>[0], authored, config), defaults?.applications[app.id], mounts)),
    packages: packages.map((pkg) => authoredSources(packageChoices(pkg, authored, config), defaults?.packages[pkg.id], mounts)),
  };
}

export function projectHttpRuntimeOptionsDefinition(): OwnerHttpRuntimeOptionsDefinition {
  const definition = getHttpRuntimeOptionsDefinition();
  return { ...definition, options: Object.fromEntries(Object.entries(definition.options).map(([legacyId, option]) => {
    const id = httpDecisionIdByField[legacyId] ?? legacyId;
    return [id, { ...option, id, path: `applications.<id>.architecture.extensions.http.decisions.${id}`,
      ...(option.requires ? { requires: option.requires.map((required) => httpDecisionIdByField[required] ?? required) } : {}),
    }];
  })) as OwnerHttpRuntimeOptionsDefinition["options"] };
}

export function projectHttpRuntimeOptionValues(options?: FastifyRuntimeOptions): Record<OwnerHttpRuntimeOptionId, unknown> | null {
  if (!options) return null;
  return Object.fromEntries(Object.entries(httpDecisionKeys)
    .map(([id, legacyId]) => [id, options[legacyId] ?? null])) as Record<OwnerHttpRuntimeOptionId, unknown>;
}
