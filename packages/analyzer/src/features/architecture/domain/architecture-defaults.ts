import { authoredRepositoryConfigV4Schema, defaultChoiceSchemas, isProfileNullPlaceholder, ownerTemplateChoiceValue } from "#src/features/architecture/domain/architecture-defaults-schema.js";
import type {
  ArchitectureChoiceDeclarations, ArchitectureChoiceOrigin, ArchitectureDefaultsOwner, ArchitectureDefaultsProfile,
  ArchitectureDefaultsResolution, AuthoredRepositoryConfigV4, ResolvedArchitectureChoice,
} from "#src/features/architecture/domain/architecture-defaults.types.js";
import { catalog } from "#src/features/architecture/domain/catalog-data.js";
import { architectureExtensionOrder } from "#src/features/architecture/domain/decisions.js";
import { validateDeclarations } from "#src/features/architecture/domain/declaration-validation.js";
import type { ArchitecturePresetSelection, ExplicitArchitectureIssue } from "#src/features/architecture/domain/model.types.js";
import type { AuthoredRepositoryConfig } from "#src/features/architecture/domain/owner-architecture-config.types.js";
import { authoredRepositoryConfigSchema } from "#src/features/architecture/domain/owner-architecture-schema.js";
import { resolveArchitecturePresets } from "#src/features/architecture/domain/presets.js";
import { uiPresentationDecisionIssue } from "#src/features/architecture/domain/ui-presentation-policy.js";
import { extensionRequirements } from "#src/features/architecture/domain/validate-catalog.js";

type ChoiceKind = ResolvedArchitectureChoice["kind"];
type Selection = Omit<ResolvedArchitectureChoice, "kind" | "id" | "editKeys">;
type Scope = Record<ChoiceKind, Map<string, Selection>>;
interface Unit extends ArchitectureChoiceDeclarations {
  readonly presets?: Readonly<Record<string, ArchitecturePresetSelection>>;
}
interface Owner extends ArchitectureChoiceDeclarations {
  readonly featureDefaults?: Unit;
  readonly moduleDefaults?: Unit;
  readonly features?: Readonly<Record<string, Unit>>;
  readonly modules?: Readonly<Record<string, Unit>>;
}
const kinds = ["extensions", "decisions"] as const;
const port = "ports-and-adapters";
const layout = "ports-and-adapters-layout";
const emptyScope = (): Scope => ({ extensions: new Map(), decisions: new Map() });
const choice = (value: unknown, source: ArchitectureChoiceOrigin): Selection => ({
  value, source, active: value !== null && value !== false, blockedBy: [],
});
const issue = (keys: readonly string[], code: string, message: string): ExplicitArchitectureIssue => ({
  field: keys.join("."), code, message, hint: "Declare the required choices in this scope or in its applicable template.",
});

export function hasArchitectureVersion(value: unknown): value is { readonly architectureVersion: unknown } {
  return typeof value === "object" && value !== null && Object.hasOwn(value, "architectureVersion");
}

export function isArchitectureDefaultsConfig(value: unknown): value is AuthoredRepositoryConfigV4 {
  return hasArchitectureVersion(value) && value.architectureVersion === 4;
}

function applyChoices(parent: Scope, input: ArchitectureChoiceDeclarations, origin: ArchitectureChoiceOrigin,
  defaultsScope?: ArchitectureDefaultsProfile | (typeof defaultChoiceSchemas)[ArchitectureDefaultsProfile]["owner" | "template"]): Scope {
  const next = { extensions: new Map(parent.extensions), decisions: new Map(parent.decisions) };
  for (const kind of kinds) for (const [id, declared] of Object.entries(input[kind] ?? {})) {
    const value = typeof defaultsScope === "string" ? ownerTemplateChoiceValue(defaultsScope, kind, id, declared) : declared;
    if (value === undefined || value === null && defaultsScope && typeof defaultsScope !== "string" && isProfileNullPlaceholder(defaultsScope, kind, id)) continue;
    next[kind].set(id, choice(value, { ...origin, keys: [...origin.keys, kind, id] }));
  }
  return next;
}

function selectedHere(selection: Selection | undefined, origin: ArchitectureChoiceOrigin, kind: ChoiceKind, id: string) {
  return selection?.source?.keys.join(".") === [...origin.keys, kind, id].join(".");
}

function enableExtensions(scope: Scope, owner: Scope, origin: ArchitectureChoiceOrigin, issues: ExplicitArchitectureIssue[]) {
  const extension = (id: string) => scope.extensions.get(id) ?? owner.extensions.get(id);
  for (const id of architectureExtensionOrder) {
    const selection = scope.extensions.get(id);
    if (selection?.value !== true) continue;
    const blockedBy = extensionRequirements(catalog.extensions[id]).filter((dependency) => extension(dependency)?.value === false);
    if (!blockedBy.length) continue;
    if (selectedHere(selection, origin, "extensions", id)) {
      issues.push(issue(selection.source!.keys, "extension-prerequisite", `Extension ${id} requires ${blockedBy.join(", ")} in this scope.`));
    }
    scope.extensions.set(id, { ...selection, value: false, active: false, blockedBy });
  }
}

function maskDecisions(scope: Scope, owner: Scope, ids: readonly string[], requirements: (id: string, value: unknown) => string[],
  origin: ArchitectureChoiceOrigin, issues: ExplicitArchitectureIssue[], complete = false, omitInactive = false) {
  const extension = (id: string) => scope.extensions.get(id) ?? owner.extensions.get(id);
  for (const id of ids) {
    const selection = scope.decisions.get(id);
    const required = requirements(id, selection?.value);
    const blockedBy = required.filter((dependency) => extension(dependency)?.value === false);
    if (blockedBy.length) {
      if (selection && selection.value != null && selectedHere(selection, origin, "decisions", id)) {
        issues.push(issue(selection.source!.keys, "inactive-decision", `Decision ${id} requires ${blockedBy.join(", ")} in this scope.`));
      }
      scope.decisions.set(id, { value: omitInactive ? undefined : null, active: false, source: selection?.source ?? null, blockedBy });
    } else if (complete && selection?.value == null && required.every((dependency) => extension(dependency)?.value === true)) {
      issues.push(issue([...origin.keys, "decisions", id], selection?.value === null ? "active-null" : "required",
        `Active decision ${id} needs an explicit choice.`));
    }
  }
}

function reactRequirements(id: string, value: unknown) {
  const definition = catalog.decisions[id];
  const option = typeof value === "string" ? definition.options[value] : undefined;
  return [...new Set([...extensionRequirements(definition), ...extensionRequirements(option ?? {})])];
}

function projected(scope: Scope) {
  return {
    extensions: Object.fromEntries<unknown>([...scope.extensions].map(([id, entry]) => [id, entry.value])),
    decisions: Object.fromEntries<unknown>([...scope.decisions].filter(([, entry]) => entry.value !== undefined).map(([id, entry]) => [id, entry.value])),
  };
}

function records(scope: Scope, keys: readonly string[]): ResolvedArchitectureChoice[] {
  return kinds.flatMap((kind) => [...scope[kind]].map(([id, selection]) => ({
    ...selection, value: selection.value ?? null, kind, id, editKeys: [...keys, kind, id],
  })));
}

function expandOwner(profile: ArchitectureDefaultsProfile, defaults: AuthoredRepositoryConfigV4["defaults"], id: string,
  input: Owner, keys: readonly string[], issues: ExplicitArchitectureIssue[]) {
  const specification = defaultChoiceSchemas[profile];
  const { featureDefaults, moduleDefaults, features, modules } = input;
  const metadata: Record<string, unknown> = { ...input };
  for (const field of ["extensions", "decisions", "featureDefaults", "moduleDefaults", "features", "modules"]) Reflect.deleteProperty(metadata, field);
  const react = profile === "react-client";
  const profileKeys = ["defaults", profile];
  const profileOrigin = { level: "profile", keys: profileKeys } as const;
  const ownerOrigin = { level: "owner", keys } as const;
  const ownerTemplateOrigin = { level: "owner-template", keys: [...keys, specification.key] } as const;
  const ownerScope = applyChoices(applyChoices(emptyScope(), defaults[profile], profileOrigin, specification.owner), input, ownerOrigin);
  const localTemplate = featureDefaults ?? moduleDefaults;
  const units = features ?? modules;
  const templateAvailable = profile !== "package" || ownerScope.decisions.get("layout")?.value === "feature-layered";
  if (!templateAvailable && localTemplate !== undefined) {
    issues.push(issue(ownerTemplateOrigin.keys, "invalid-scope", "Feature defaults require a feature-layered package."));
  }
  const ownerDecisionIds = Object.keys(specification.owner.decisions.properties!);
  const unitDecisionIds = Object.keys(specification.template.decisions.properties!);
  if (react) {
    enableExtensions(ownerScope, emptyScope(), ownerOrigin, issues);
    maskDecisions(ownerScope, emptyScope(), ownerDecisionIds, reactRequirements, ownerOrigin, issues, true);
  } else if (profile === "package" && (ownerScope.extensions.get(port)?.value === true || ownerScope.decisions.has(layout))) {
    maskDecisions(ownerScope, emptyScope(), [layout], () => [port], ownerOrigin, issues, true);
  }

  function prepareScope(scope: Scope, origin: ArchitectureChoiceOrigin, complete: boolean, unit?: Unit, name?: string) {
    if (react) {
      enableExtensions(scope, ownerScope, origin, issues);
      if (unit?.presets !== undefined && name !== undefined) {
        try {
          const enabled = { ...projected(ownerScope).extensions, ...projected(scope).extensions } as Record<string, boolean>;
          const { presetDecisions } = resolveArchitecturePresets({
            blueprint: "feature-layered", features: { [name]: { presets: { ...unit.presets }, decisions: unit.decisions as Record<string, string> | undefined } },
          }, name, enabled);
          for (const [decision, preset] of presetDecisions) {
            if (Object.hasOwn(unit.decisions ?? {}, decision)) continue;
            scope.decisions.set(decision, choice(preset.value, {
              level: "preset", keys: [...origin.keys, "presets", preset.module],
              preset: { id: preset.preset, version: preset.version },
            }));
          }
        } catch (error) {
          issues.push(issue([...origin.keys, "presets"], "preset-prerequisite", (error as Error).message));
        }
      }
      maskDecisions(scope, ownerScope, unitDecisionIds, reactRequirements, origin, issues, complete);
    } else {
      maskDecisions(scope, ownerScope, [layout], () => [port], origin, issues, complete,
        profile === "node-server");
    }
  }

  const profileTemplateOrigin = { level: "profile", keys: [...profileKeys, specification.key] } as const;
  const templateDefaults = templateAvailable ? defaults[profile][specification.key] ?? {} : {};
  const profileTemplate = applyChoices(emptyScope(), templateDefaults, profileTemplateOrigin, specification.template);
  // A disabled capability discards its parameters at the level where it is disabled.
  // Lower levels must explicitly reselect these parameters or use a compatible preset.
  prepareScope(profileTemplate, profileTemplateOrigin, false);
  const template = applyChoices(profileTemplate, templateAvailable ? localTemplate ?? {} : {}, ownerTemplateOrigin, profile);
  prepareScope(template, ownerTemplateOrigin, react);

  const unitRecords = Object.create(null) as Record<string, ResolvedArchitectureChoice[]>;
  const projectedUnits = Object.fromEntries(Object.entries(units ?? {}).map(([name, unit]) => {
    const unitKeys = [...keys, specification.units, name];
    const origin = { level: "unit", keys: unitKeys } as const;
    const scope = applyChoices(template, unit, origin);
    prepareScope(scope, origin, true, unit, name);
    unitRecords[name] = records(scope, unitKeys);
    return [name, { ...projected(scope), ...(react ? { presets: unit.presets ?? {} } : {}) }];
  }));
  const provenance: ArchitectureDefaultsOwner = {
    id, profile, choices: records(ownerScope, keys), units: unitRecords,
    ...(templateAvailable ? { template: records(template, ownerTemplateOrigin.keys),
      unitKind: react || profile === "package" ? "feature" : "module" } : {}),
  };
  return {
    architecture: { ...metadata, ...projected(ownerScope),
      ...(react ? { extensions: { ...projected(ownerScope).extensions, ...projected(template).extensions },
        decisions: { ...projected(ownerScope).decisions, ...projected(template).decisions } } : {}),
      ...(units === undefined ? {} : { [specification.units]: projectedUnits }),
    },
    provenance,
  };
}

type Expansion = { readonly issues: ExplicitArchitectureIssue[]; readonly expanded?: never; readonly provenance?: never } |
  { readonly issues: ExplicitArchitectureIssue[]; readonly expanded: AuthoredRepositoryConfig; readonly provenance: ArchitectureDefaultsResolution };

/** Translate abbreviated declarations into the established profile inputs, keeping source identity separate. */
export function expandArchitectureDefaults(config: unknown): Expansion {
  const issues = validateDeclarations(authoredRepositoryConfigV4Schema, config);
  if (issues.length) return { issues };
  const declaration = config as AuthoredRepositoryConfigV4;
  const { defaults, applications, packages } = declaration;
  const root = { ...declaration };
  for (const field of ["defaults", "architectureVersion", "applications", "packages"]) Reflect.deleteProperty(root, field);
  const applicationSources = Object.create(null) as Record<string, ArchitectureDefaultsOwner>;
  const packageSources = Object.create(null) as Record<string, ArchitectureDefaultsOwner>;
  function expandEntries<T extends { readonly architecture: Owner }>(entries: Readonly<Record<string, T>>,
    collection: "applications" | "packages", sources: Record<string, ArchitectureDefaultsOwner>,
    profile: (entry: T) => ArchitectureDefaultsProfile) {
    return Object.fromEntries(Object.entries(entries).map(([id, entry]) => {
      const keys = [collection, id, "architecture"];
      const { architecture, provenance } = expandOwner(profile(entry), defaults, id, entry.architecture, keys, issues);
      const scopes: (readonly [readonly string[], Unit])[] = [[keys, entry.architecture],
        ...Object.entries(entry.architecture.features ?? {}).map(([name, unit]) => [[...keys, "features", name], unit] as const)];
      for (const [scopeKeys, scope] of scopes) {
        for (const [decision, value] of Object.entries(scope.decisions ?? {})) {
          const problem = uiPresentationDecisionIssue(decision, value);
          if (problem) issues.push(issue([...scopeKeys, "decisions", decision], "invalid-choice", problem));
        }
      }
      sources[id] = provenance;
      return [id, { ...entry, architecture }];
    }));
  }
  const expanded: unknown = {
    ...root, architectureVersion: 3,
    applications: expandEntries(applications, "applications", applicationSources, (entry) => entry.profile.id),
    packages: expandEntries(packages, "packages", packageSources, () => "package"),
  };
  if (issues.length) return { issues };
  const structural = validateDeclarations(authoredRepositoryConfigSchema, expanded);
  if (structural.length) return { issues: structural };
  return { issues, expanded: expanded as AuthoredRepositoryConfig, provenance: { applications: applicationSources, packages: packageSources } };
}
