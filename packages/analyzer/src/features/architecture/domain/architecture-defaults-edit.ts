import { evaluateRepeatedArchitectureChoices } from "#src/features/architecture/domain/architecture-defaults-quality.js";
import { completeArchitectureProfileDefaults, defaultChoiceSchemas, missingArchitectureProfileDefaults, normalizeArchitectureDefaultsLayout } from "#src/features/architecture/domain/architecture-defaults-schema.js";
import { expandArchitectureDefaults } from "#src/features/architecture/domain/architecture-defaults.js";
import type {
  ArchitectureChoiceEdit, ArchitectureChoiceEditResult, ArchitectureChoiceRecipient, ArchitectureChoiceTarget,
  ArchitectureDefaultsOwner, AuthoredRepositoryConfigV4, ResolvedArchitectureChoice,
} from "#src/features/architecture/domain/architecture-defaults.types.js";
import { canonicalJson } from "#src/features/architecture/domain/canonical-json.js";
import { authorRepositoryConfiguration } from "#src/features/architecture/domain/owner-architecture-config.js";
import type { AuthoredClientArchitecture, AuthoredRepositoryConfig } from "#src/features/architecture/domain/owner-architecture-config.types.js";
import { readRepositoryConfiguration } from "#src/features/architecture/domain/repository-model.js";
import type { RepositoryModelConfig } from "#src/features/architecture/domain/repository-model.types.js";

type Mapping = Record<string, unknown>;
const isMapping = (input: unknown): input is Mapping => input !== null && typeof input === "object" && !Array.isArray(input);
const equal = (before: unknown, after: unknown) => before === after || canonicalJson(before) === canonicalJson(after);
const unitKey = (kind: "module" | "feature") => kind === "module" ? "modules" : "features";


function at(input: unknown, keys: readonly string[]): unknown {
  return keys.reduce<unknown>((parent, key) => isMapping(parent) && Object.hasOwn(parent, key) ? parent[key] : undefined, input);
}

function entries(owner: ArchitectureDefaultsOwner, scope: ArchitectureChoiceTarget["scope"], unit?: string) {
  if (scope === "owner") return [[undefined, owner.choices]] as const;
  if (scope === "template") return [[undefined, owner.template ?? []], ...Object.entries(owner.units)] as const;
  return [[unit, owner.units[unit ?? ""] ?? []]] as const;
}

function recipients(
  prior: NonNullable<ReturnType<typeof expandArchitectureDefaults>["provenance"]>,
  next: NonNullable<ReturnType<typeof expandArchitectureDefaults>["provenance"]>,
  target: ArchitectureChoiceTarget, choice: "extensions" | "decisions", id: string, editKeys: string[],
) {
  const changed: ArchitectureChoiceRecipient[] = [];
  const overridden: ArchitectureChoiceRecipient[] = [];
  for (const [collection, owners] of Object.entries(prior) as [keyof typeof next, typeof next.applications][]) {
    const kind = collection === "applications" ? "application" : "package";
    for (const owner of Object.values(owners)) {
      if ("profile" in target ? owner.profile !== target.profile : owner.id !== target.owner.id || kind !== target.owner.kind) continue;
      const afterOwner = next[collection][owner.id];
      const unit = "unit" in target ? target.unit : undefined;
      const afterByScope = new Map(entries(afterOwner, target.scope, unit));
      for (const [name, beforeChoices] of entries(owner, target.scope, unit)) {
        const match = (entry: ResolvedArchitectureChoice) => entry.kind === choice && entry.id === id;
        const before = beforeChoices.find(match);
        const after = afterByScope.get(name)?.find(match);
        if (!before && !after) continue;
        const recipient: ArchitectureChoiceRecipient = {
          owner: { kind, id: owner.id }, scope: name !== undefined ? "unit" : target.scope === "template" ? "template" : "owner",
          ...(name === undefined ? {} : { unit: name }), ...(before ? { before } : {}), ...(after ? { after } : {}),
        };
        if (!equal(before, after)) changed.push(recipient);
        else if (after?.source && !equal(after.source.keys, editKeys)) overridden.push(recipient);
      }
    }
  }
  return { changed, overridden };
}

/** Edit a declared choice without materializing its siblings, then validate the complete result. */
export function editRepositoryArchitectureChoice(config: AuthoredRepositoryConfigV4, edit: ArchitectureChoiceEdit): ArchitectureChoiceEditResult {
  const prior = expandArchitectureDefaults(config);
  if (!prior.provenance) throw new TypeError("Architecture choice edits require a valid version 4 declaration.");
  const { target, choice, id } = edit;
  if (!["extensions", "decisions"].includes(choice) || !/^[a-z][a-z0-9-]*$/.test(id) || id === "constructor" || id === "prototype" ||
      !["owner", "template", "feature", "module"].includes(target.scope) ||
      !["set", "inherit"].includes(edit.action) || (edit.action === "set" && !Object.hasOwn(edit, "value"))) {
    throw new TypeError("Choose a valid architecture selection and either set an explicit value or restore inheritance.");
  }
  if ("owner" in target && target.scope === "template" && edit.action === "set" && (edit.value === null || edit.value === "inherit")) {
    throw new TypeError("Use the inherit action to remove an owner template override.");
  }
  const scopeKeys: string[] = [];
  if ("profile" in target) {
    if (!Object.hasOwn(defaultChoiceSchemas, target.profile) || !["owner", "template"].includes(target.scope)) {
      throw new TypeError("Choose a supported profile and its owner defaults or unit template.");
    }
    scopeKeys.push("defaults", target.profile);
    if (target.scope === "template") scopeKeys.push(defaultChoiceSchemas[target.profile].key);
  } else {
    if (target.owner.kind !== "application" && target.owner.kind !== "package") throw new TypeError("Choose an application or package owner.");
    const collection = target.owner.kind === "application" ? "applications" : "packages";
    const owner = prior.provenance[collection][target.owner.id];
    if (!owner) throw new TypeError(`Unknown ${target.owner.kind} ${target.owner.id}.`);
    scopeKeys.push(collection, owner.id, "architecture");
    if (target.scope === "template") {
      if (!owner.unitKind) throw new TypeError(`Owner ${owner.id} does not have a unit template.`);
      scopeKeys.push(defaultChoiceSchemas[owner.profile].key);
    }
    if (target.scope === "feature" || target.scope === "module") {
      if (typeof target.unit !== "string" || target.scope !== owner.unitKind || !Object.hasOwn(owner.units, target.unit)) {
        throw new TypeError(`Owner ${owner.id} does not declare ${target.scope} ${target.unit}.`);
      }
      scopeKeys.push(unitKey(target.scope), target.unit);
    }
  }
  const result = structuredClone(config);
  const scope = at(result, scopeKeys);
  if (edit.action === "inherit") {
    const group = at(result, [...scopeKeys, choice]);
    if (isMapping(group) && isMapping(scope)) {
      delete group[id];
      if (!Object.keys(group).length) delete scope[choice];
    }
    if (target.scope === "template" && isMapping(scope) && !Object.keys(scope).length) {
      const parent = at(result, scopeKeys.slice(0, -1)) as Mapping;
      delete parent[scopeKeys[scopeKeys.length - 1]];
    }
  } else {
    const parent = at(result, scopeKeys.slice(0, -1)) as Mapping;
    const destination = isMapping(scope) ? scope : (parent[scopeKeys[scopeKeys.length - 1]] = {});
    const current = isMapping(destination[choice]) ? destination[choice] : {};
    destination[choice] = { ...current, [id]: structuredClone(edit.value) };
  }
  readRepositoryConfiguration(result);
  const declaration = "profile" in target && edit.action === "inherit" && !missingArchitectureProfileDefaults(config.defaults).length
    ? completeArchitectureProfileDefaults(result) : result;
  const next = expandArchitectureDefaults(declaration).provenance!;
  const editKeys = [...scopeKeys, choice, id];
  return { config: declaration, editKeys, ...recipients(prior.provenance, next, target, choice, id, editKeys) };
}

/** Historical active server modules without a saved layout use the flat contract. */
export function compatibleArchitectureDefaultsProjection(config: RepositoryModelConfig): RepositoryModelConfig {
  const copy = structuredClone(config);
  for (const application of Object.values(copy.applications)) {
    if (application.architecture?.profile !== "module-layered") continue;
    for (const module of Object.values(application.architecture.modules)) {
      if (module.portsAndAdapters && module.portsAndAdaptersLayout === undefined) Object.assign(module, { portsAndAdaptersLayout: "flat" });
    }
  }
  return copy;
}

/** Split the historical React owner choices from its feature template before comparing declarations. */
export function splitArchitectureDefaults(config: AuthoredRepositoryConfig): AuthoredRepositoryConfigV4 {
  const applications = Object.fromEntries<AuthoredRepositoryConfigV4["applications"][string]>(Object.entries(config.applications).map(([id, application]) => {
    if (application.profile.id !== "react-client") return [id, application];
    const { decisions, extensions, ...architecture } = application.architecture as AuthoredClientArchitecture;
    const template = defaultChoiceSchemas["react-client"].template;
    const partition = (values: Readonly<Record<string, unknown>>, allowed: Mapping) => {
      const pairs = Object.entries(values);
      return [Object.fromEntries<unknown>(pairs.filter(([key]) => !Object.hasOwn(allowed, key))),
        Object.fromEntries<unknown>(pairs.filter(([key]) => Object.hasOwn(allowed, key)))];
    };
    const [ownerDecisions, templateDecisions] = partition(decisions, template.decisions.properties!);
    const [ownerExtensions, templateExtensions] = partition(extensions, template.extensions.properties!);
    return [id, { ...application, architecture: { ...architecture, decisions: ownerDecisions, extensions: ownerExtensions,
      featureDefaults: { extensions: templateExtensions, decisions: templateDecisions } } }];
  }));
  return { ...config, architectureVersion: 4, applications,
    defaults: { "react-client": {}, "node-server": {}, package: {} } };
}

function overlayDelta(declared: unknown, before: unknown, after: unknown, replaceChoices = false): unknown {
  if (equal(before, after)) return declared;
  if (!isMapping(before) || !isMapping(after)) return after;
  const next = isMapping(declared) ? { ...declared } : {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (equal(before[key], after[key])) continue;
    const value = replaceChoices ? after[key] : overlayDelta(next[key], before[key], after[key], key === "decisions" || key === "extensions");
    if (value === undefined) delete next[key];
    else next[key] = value;
  }
  return next;
}

/** Translate a change to the full effective model into a delta against its authored form. */
export function updateArchitectureDefaultsConfiguration(config: AuthoredRepositoryConfigV4, target: RepositoryModelConfig,
  current: RepositoryModelConfig = readRepositoryConfiguration(config)): AuthoredRepositoryConfigV4 {
  const before = splitArchitectureDefaults(authorRepositoryConfiguration(compatibleArchitectureDefaultsProjection(current)));
  const after = splitArchitectureDefaults(authorRepositoryConfiguration(compatibleArchitectureDefaultsProjection(target)));
  const declaration = overlayDelta(config, before, after) as AuthoredRepositoryConfigV4;
  const repeated = evaluateRepeatedArchitectureChoices(declaration, (keys) => at(before, keys.slice(0, -2)) === undefined);
  if (!repeated.length) return normalizeArchitectureDefaultsLayout(declaration, config);
  const abbreviated = structuredClone(declaration);
  for (const { local } of repeated) {
    const keys = local.editKeys;
    const container = at(abbreviated, keys.slice(0, -2)) as Mapping;
    const group = container[local.kind] as Mapping;
    delete group[local.id];
    if (!Object.keys(group).length) delete container[local.kind];
  }
  const updated = equal(expandArchitectureDefaults(declaration).expanded, expandArchitectureDefaults(abbreviated).expanded)
    ? abbreviated : declaration;
  return normalizeArchitectureDefaultsLayout(updated, config);
}
