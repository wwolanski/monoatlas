import { compatibleArchitectureDefaultsProjection, splitArchitectureDefaults } from "#src/features/architecture/domain/architecture-defaults-edit.js";
import { defaultChoiceSchemas, isProfileNullPlaceholder, normalizeArchitectureDefaultsLayout } from "#src/features/architecture/domain/architecture-defaults-schema.js";
import { expandArchitectureDefaults, isArchitectureDefaultsConfig } from "#src/features/architecture/domain/architecture-defaults.js";
import type { ArchitectureDefaultsProfile, ArchitectureDefaultsTransfer, AuthoredRepositoryConfigV4 } from "#src/features/architecture/domain/architecture-defaults.types.js";
import { canonicalJson } from "#src/features/architecture/domain/canonical-json.js";
import { authorRepositoryConfiguration } from "#src/features/architecture/domain/owner-architecture-config.js";
import { readRepositoryConfiguration } from "#src/features/architecture/domain/repository-model.js";

interface PreparedArchitectureDefaults {
  readonly config: AuthoredRepositoryConfigV4;
  readonly transfers: ArchitectureDefaultsTransfer[];
}

type Mapping = Record<string, unknown>;
type Choices = (typeof defaultChoiceSchemas)[ArchitectureDefaultsProfile]["owner" | "template"];
const kinds = ["extensions", "decisions"] as const;
const isMapping = (input: unknown): input is Mapping => input !== null && typeof input === "object" && !Array.isArray(input);
const equality = (before: unknown, after: unknown) => before === after || canonicalJson(before) === canonicalJson(after);
const safeToShare = (id: string, value: unknown) =>
  !(["http", "logging", "schedule", "workers", "facade", "portable"].includes(id) && value !== null);

interface Scope {
  value: Mapping;
  keys: readonly string[];
}

function at(input: unknown, keys: readonly string[]): unknown {
  return keys.reduce<unknown>((parent, key) => isMapping(parent) && Object.hasOwn(parent, key) ? parent[key] : undefined, input);
}

function mappings(value: unknown): [string, Mapping][] {
  return isMapping(value) ? Object.entries(value).filter((entry): entry is [string, Mapping] => isMapping(entry[1])) : [];
}

function compact(scope: Scope) {
  for (const kind of kinds) if (isMapping(scope.value[kind]) && !Object.keys(scope.value[kind]).length) delete scope.value[kind];
  if (isMapping(scope.value.presets) && !Object.keys(scope.value.presets).length) delete scope.value.presets;
}

function sharedChoices(from: readonly Scope[], to: Scope, allowed: Choices, transfers: ArchitectureDefaultsTransfer[]) {
  if (!from.length) return;
  for (const kind of kinds) for (const id of Object.keys(allowed[kind].properties!)) {
    const values = from.map((scope) => at(scope.value, [kind, id]));
    const value = values[0];
    if (value === undefined || !safeToShare(id, value) || values.some((other) => !equality(value, other))) continue;
    if (value === null && to.keys[0] === "defaults" && isProfileNullPlaceholder(allowed, kind, id)) continue;
    const existing = to.value[kind];
    const target = isMapping(existing) ? existing : (to.value[kind] = {});
    target[id] = value;
    for (const source of from) {
      delete (source.value[kind] as Mapping)[id];
      transfers.push({ from: [...source.keys, kind, id], to: [...to.keys, kind, id] });
    }
  }
  from.forEach(compact);
}

function difference(before: unknown, after: unknown, keys: string[] = []): { keys: string[]; before: unknown; after: unknown } | null {
  if (equality(before, after)) return null;
  if (!isMapping(before) || !isMapping(after)) return { keys, before, after };
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const diff = difference(before[key], after[key], [...keys, key]);
    if (diff) return diff;
  }
  return null;
}

export function assertArchitectureDefaultsEquivalent(before: unknown, after: unknown): void {
  const original = compatibleArchitectureDefaultsProjection(readRepositoryConfiguration(before));
  const migrated = compatibleArchitectureDefaultsProjection(readRepositoryConfiguration(after));
  const diff = difference(original, migrated);
  if (diff) {
    throw new Error(`Configuration v4 would change ${diff.keys.join(".")}: ${JSON.stringify(diff.before)} → ${JSON.stringify(diff.after)}.`);
  }
}

/** Factor unanimous choices, then check every removed override against the full effective declaration. */
export function prepareArchitectureDefaults(input: unknown): PreparedArchitectureDefaults {
  if (isArchitectureDefaultsConfig(input)) {
    readRepositoryConfiguration(input);
    const config = normalizeArchitectureDefaultsLayout(structuredClone(input));
    assertArchitectureDefaultsEquivalent(input, config);
    return { config, transfers: [] };
  }
  const original = compatibleArchitectureDefaultsProjection(readRepositoryConfiguration(input));
  const config = splitArchitectureDefaults(authorRepositoryConfiguration(original));
  const transfers: ArchitectureDefaultsTransfer[] = [];
  const collections = ["applications", "packages"] as const;
  const groupedOwners = new Map<ArchitectureDefaultsProfile, Scope[]>();
  const declaredUnits: Scope[] = [];
  for (const collection of collections) for (const id of Object.keys(config[collection])) {
    const profile: ArchitectureDefaultsProfile = collection === "applications" ? config.applications[id].profile.id : "package";
    const value = config[collection][id].architecture as Mapping;
    const scope = { value, keys: [collection, id, "architecture"] };
    const owners = groupedOwners.get(profile) ?? [];
    owners.push(scope);
    groupedOwners.set(profile, owners);
    const specification = defaultChoiceSchemas[profile];
    const units = mappings(value[specification.units]).map(([id, value]) => ({ value, keys: [...scope.keys, specification.units, id] }));
    declaredUnits.push(...units);
    if (!units.length || profile === "react-client" || profile === "package" && at(value, ["decisions", "layout"]) !== "feature-layered") continue;
    const template: Scope = { value: {}, keys: [...scope.keys, specification.key] };
    sharedChoices(units, template, specification.template, transfers);
    if (Object.keys(template.value).length) value[specification.key] = template.value;
  }
  for (const [profile, owners] of groupedOwners) {
    const specification = defaultChoiceSchemas[profile];
    const profileScope: Scope = { value: config.defaults[profile] as Mapping, keys: ["defaults", profile] };
    const eligible = owners.filter(({ value }) => profile !== "package" || at(value, ["decisions", "layout"]) === "feature-layered");
    const templates = eligible.map(({ value, keys }) => ({
      value: isMapping(value[specification.key]) ? value[specification.key] : {},
      keys: [...keys, specification.key],
    } as Scope));
    const central: Scope = { value: {}, keys: [...profileScope.keys, specification.key] };
    sharedChoices(templates, central, specification.template, transfers);
    if (Object.keys(central.value).length) profileScope.value[specification.key] = central.value;
    for (const { value } of eligible) {
      const remaining = value[specification.key];
      if (isMapping(remaining) && !Object.keys(remaining).length) delete value[specification.key];
    }
    sharedChoices(owners, profileScope, specification.owner, transfers);
  }

  assertArchitectureDefaultsEquivalent(original, config);
  const expanded = expandArchitectureDefaults(config).expanded!;
  // Check each unit's redundant choices independently. An explicit exception or
  // a decision needed after re-enabling a capability therefore stays local.
  for (const scope of declaredUnits) {
    for (const kind of kinds) for (const [id, value] of Object.entries(isMapping(scope.value[kind]) ? scope.value[kind] : {})) {
      const map = scope.value[kind] as Mapping;
      delete map[id];
      const result = expandArchitectureDefaults(config);
      if (!result.expanded || !equality(expanded, result.expanded)) {
        map[id] = value;
        continue;
      }
      const [collection, owner, , , unit] = scope.keys;
      const winner = result.provenance[collection as typeof collections[number]][owner].units[unit]?.find((entry) => entry.kind === kind && entry.id === id);
      if (winner?.source) transfers.push({ from: [...scope.keys, kind, id], to: winner.source.keys });
    }
    compact(scope);
  }
  // Serialize no masked nulls for React when the same level still projects the
  // inactive value. Keep nulls with independent meaning, such as portable.
  for (const [profile, owners] of groupedOwners) {
    if (profile !== "react-client") continue;
    const templates = [config.defaults[profile].featureDefaults, ...owners.map(({ value }) => value.featureDefaults)];
    for (const template of templates) {
      if (!isMapping(template) || !isMapping(template.decisions)) continue;
      for (const [id, value] of Object.entries(template.decisions)) if (value === null) {
        delete template.decisions[id];
        const candidate = expandArchitectureDefaults(config);
        if (!candidate.expanded || !equality(expanded, candidate.expanded)) template.decisions[id] = value;
      }
      compact({ value: template, keys: [] });
    }
  }
  const completed = normalizeArchitectureDefaultsLayout(config);
  assertArchitectureDefaultsEquivalent(original, completed);
  return { config: completed, transfers };
}
