import type { ArchitectureDefaultsProfile, AuthoredRepositoryConfigV4 } from "#src/features/architecture/domain/architecture-defaults.types.js";
import { canonicalJson } from "#src/features/architecture/domain/canonical-json.js";
import { catalog } from "#src/features/architecture/domain/catalog-data.js";
import { validateDeclarations } from "#src/features/architecture/domain/declaration-validation.js";
import type { DeclarationSchema } from "#src/features/architecture/domain/declaration-validation.types.js";
import { FEATURE_NAME_PATTERN } from "#src/features/architecture/domain/feature-name.js";
import { authoredRepositoryConfigSchema, ownerArchitectureSchemas } from "#src/features/architecture/domain/owner-architecture-schema.js";

type Properties = NonNullable<DeclarationSchema["properties"]>;
type Choices = { readonly extensions: DeclarationSchema; readonly decisions: DeclarationSchema };
const object = (properties: Properties, required: readonly string[] = []): DeclarationSchema =>
  ({ type: "object", additionalProperties: false, properties, required });
const select = (properties: Properties, ids: readonly string[]): Properties =>
  Object.fromEntries(ids.map((id) => [id, properties[id]]));
const choices = (schema: DeclarationSchema, decisions?: readonly string[], extensions?: readonly string[]): Choices => ({
  extensions: object(extensions ? select(schema.properties!.extensions.properties!, extensions) : schema.properties!.extensions.properties!),
  decisions: object(decisions ? select(schema.properties!.decisions.properties!, decisions) : schema.properties!.decisions.properties!),
});
const profileChoices = (choices: Choices): Choices => {
  const nullable = (group: DeclarationSchema) => object(Object.fromEntries(Object.entries(group.properties!).map(([id, schema]) =>
    [id, { if: { type: "null" }, else: schema }])));
  return { extensions: nullable(choices.extensions), decisions: nullable(choices.decisions) };
};
const replace = (schema: DeclarationSchema, properties: Properties, optional: readonly string[]): DeclarationSchema =>
  ({ ...schema, properties: { ...schema.properties, ...properties }, required: schema.required?.filter((key) => !optional.includes(key)) });

const client = ownerArchitectureSchemas["react-client"] as DeclarationSchema;
const server = ownerArchitectureSchemas["node-server"] as DeclarationSchema;
const pkg = ownerArchitectureSchemas.package as DeclarationSchema;
const clientFeatures = client.properties!.features;
const serverModules = server.properties!.modules;
const packageFeatures = pkg.properties!.features;
const blueprint = catalog.blueprints["feature-layered"];

const rootIds = (definitions: Readonly<Record<string, { readonly scope: string }>>) =>
  Object.keys(definitions).filter((id) => definitions[id].scope === "repository");

const reactOwner = choices(client, rootIds(catalog.decisions), rootIds(catalog.extensions));
const clientOwner = choices(client, [...Object.keys(reactOwner.decisions.properties!),
  ...Object.keys(client.properties!.decisions.properties!).filter((id) => !Object.hasOwn(catalog.decisions, id))], rootIds(catalog.extensions));
const reactUnitSchema = clientFeatures.patternProperties![FEATURE_NAME_PATTERN];
const reactTemplate = choices(reactUnitSchema, blueprint.featureOverrides, blueprint.extensionOverrides);
const reactUnit = object({ ...choices(reactUnitSchema), presets: reactUnitSchema.properties!.presets });
const moduleSchema = serverModules.additionalProperties as DeclarationSchema;
const serverTemplate = choices(moduleSchema, ["ports-and-adapters-layout", "portable"]);
const serverUnit = object(choices(moduleSchema));
const packageUnitSchema = packageFeatures.additionalProperties as DeclarationSchema;
const packageTemplate = choices(packageUnitSchema, ["ports-and-adapters-layout", "portable", "public-entries"]);
const packageUnit = object(choices(packageUnitSchema));
const packageDefaults = choices(pkg, ["layout", "layers", "facade", "portable", "shared-layers", "ports-and-adapters-layout"]);

export const defaultChoiceSchemas = {
  "react-client": { owner: reactOwner, template: reactTemplate, key: "featureDefaults", units: "features" },
  "node-server": { owner: choices(server, []), template: serverTemplate, key: "moduleDefaults", units: "modules" },
  package: { owner: packageDefaults, template: packageTemplate, key: "featureDefaults", units: "features" },
} as const;

/** These nullable settings can explicitly clear a choice inherited from the profile. */
function templateCanClear(profile: ArchitectureDefaultsProfile, id: string): boolean {
  return profile !== "react-client" && id === "portable" || profile === "package" && id === "ports-and-adapters-layout";
}

export function ownerTemplateChoiceValue(profile: ArchitectureDefaultsProfile, kind: keyof Choices, id: string, value: unknown): unknown {
  const canClear = kind === "decisions" && templateCanClear(profile, id);
  if (value === "inherit" || value === null && !canClear) return undefined;
  return value === false && canClear ? null : value;
}

const defaultsGroup = (schema: DeclarationSchema) => Object.fromEntries(Object.keys(schema.properties!).map((id) => [id, null]));
const defaultChoices = (choices: Choices) => ({ extensions: defaultsGroup(choices.extensions), decisions: defaultsGroup(choices.decisions) });
const profileDefaultsShape = Object.fromEntries(Object.entries(defaultChoiceSchemas).map(([id, profile]) =>
  [id, { ...defaultChoices(profile.owner), [profile.key]: defaultChoices(profile.template) }]));

/** Optional package settings can stay absent even when the profile displays a null row. */
export function isProfileNullPlaceholder(schema: Choices, kind: keyof Choices, id: string): boolean {
  return Boolean(validateDeclarations(schema[kind].properties![id], null).length) ||
    schema === packageDefaults && kind === "decisions" && ["ports-and-adapters-layout", "shared-layers"].includes(id);
}

type Mapping = Readonly<Record<string, unknown>>;
const mapping = (value: unknown): value is Mapping => value !== null && typeof value === "object" && !Array.isArray(value);

function complete(shape: Mapping, value: Mapping): Mapping {
  return {
    ...Object.fromEntries(Object.entries(shape).map(([key, defaultValue]) => {
      const current = Object.hasOwn(value, key) ? value[key] : undefined;
      return [key, mapping(defaultValue) ? complete(defaultValue, mapping(current) ? current : {}) : current === undefined ? defaultValue : current];
    })),
    ...Object.fromEntries(Object.entries(value).filter(([key]) => !Object.hasOwn(shape, key))),
  };
}

/** Fill shared profiles from the choice schema. Authored overrides stay abbreviated. */
export function completeArchitectureProfileDefaults(config: AuthoredRepositoryConfigV4): AuthoredRepositoryConfigV4 {
  return { ...config, defaults: complete(profileDefaultsShape, config.defaults) as AuthoredRepositoryConfigV4["defaults"] };
}

function missing(shape: Mapping, value: unknown, keys: string[]): string[][] {
  if (!mapping(value)) return [keys];
  return Object.entries(shape).flatMap(([key, child]) => !Object.hasOwn(value, key) ? [[...keys, key]] :
    mapping(child) ? missing(child, value[key], [...keys, key]) : []);
}

export function missingArchitectureProfileDefaults(defaults: unknown): string[][] {
  return missing(profileDefaultsShape, defaults, ["defaults"]);
}

function ownerTemplates(config: AuthoredRepositoryConfigV4) {
  const apps = Object.entries(config.applications).map(([id, app]) => ({ collection: "applications" as const, id,
    profile: app.profile.id, architecture: app.architecture }));
  const packages = Object.entries(config.packages).map(([id, pkg]) => ({
    collection: "packages" as const, id, profile: "package" as const, architecture: pkg.architecture,
  }));
  return [...apps, ...packages].flatMap(({ collection, id, profile, architecture }) => {
    const { key } = defaultChoiceSchemas[profile];
    const template = (architecture as Mapping)[key];
    return mapping(template) ? [{ keys: [collection, id, "architecture", key] as const, profile, template }] : [];
  });
}

const choiceKinds = ["extensions", "decisions"] as const;
const isLegacyTemplateValue = (value: unknown) => value === null || value === "inherit";

export function normalizeArchitectureDefaultsLayout(config: AuthoredRepositoryConfigV4, prior?: AuthoredRepositoryConfigV4): AuthoredRepositoryConfigV4 {
  const result = prior ? config : completeArchitectureProfileDefaults(config);
  const applications = { ...result.applications };
  const packages = { ...result.packages };
  for (const { keys: [collection, id, , key], profile, template } of ownerTemplates(result)) {
    const previous = prior?.[collection][id]?.architecture as Mapping | undefined;
    if (canonicalJson(template) === canonicalJson(previous?.[key])) continue;
    const local = { ...template };
    for (const kind of choiceKinds) {
      const choices = template[kind];
      if (!mapping(choices)) continue;
      const defaults = result.defaults[profile][key]?.[kind];
      const entries = Object.entries(choices).flatMap(([id, value]) => {
        if (!isLegacyTemplateValue(value)) return [[id, value]];
        // Preserve an explicit legacy clear when the profile has a value to clear.
        return value === null && kind === "decisions" && templateCanClear(profile, id) && defaults?.[id] != null ? [[id, false]] : [];
      });
      if (entries.length) local[kind] = Object.fromEntries(entries);
      else delete local[kind];
    }
    if (collection === "applications") applications[id] = { ...applications[id], architecture: { ...applications[id].architecture, [key]: local } };
    else packages[id] = { ...packages[id], architecture: { ...packages[id].architecture, [key]: local } };
  }
  return { ...result, applications, packages };
}

export function legacyArchitectureOwnerTemplateEntries(config: AuthoredRepositoryConfigV4): string[][] {
  return ownerTemplates(config).flatMap(({ keys, template }) => choiceKinds.flatMap((kind) => {
    const choices = template[kind];
    if (!mapping(choices)) return [];
    return Object.entries(choices).filter(([, value]) => isLegacyTemplateValue(value)).map(([id]) => [...keys, kind, id]);
  }));
}

function ownerTemplateSchema(profile: ArchitectureDefaultsProfile): DeclarationSchema {
  const template = defaultChoiceSchemas[profile].template;
  const decisions = Object.fromEntries(Object.entries(template.decisions.properties!).map(([id, schema]) => [
    id, { if: { enum: templateCanClear(profile, id) ? [null, "inherit", false] : [null] }, else: schema },
  ]));
  return object({ extensions: profileChoices(template).extensions, decisions: object(decisions) });
}

const clientDeclaration = replace(client, { ...clientOwner, featureDefaults: ownerTemplateSchema("react-client"),
  features: { ...clientFeatures, patternProperties: { [FEATURE_NAME_PATTERN]: reactUnit } },
}, ["extensions", "decisions"]);
const serverDeclaration = replace(server, { ...choices(server), moduleDefaults: ownerTemplateSchema("node-server"),
  modules: { ...serverModules, additionalProperties: serverUnit },
}, ["extensions", "decisions"]);
// Package conditionals depend on inherited values. They run against the full projection.
const packageDeclaration = object({ ...choices(pkg), featureDefaults: ownerTemplateSchema("package"),
  features: { ...packageFeatures, additionalProperties: packageUnit } });

const base = authoredRepositoryConfigSchema as DeclarationSchema;
const applications = base.properties!.applications;
const packages = base.properties!.packages;
const app = applications.additionalProperties as DeclarationSchema;
const pkgEntry = packages.additionalProperties as DeclarationSchema;

export const authoredRepositoryConfigV4Schema = {
  ...base,
  required: [...base.required!, "defaults"],
  properties: {
    ...base.properties,
    architectureVersion: { const: 4 },
    defaults: object(Object.fromEntries(Object.entries(defaultChoiceSchemas).map(([id, profile]) => [
      id, object({ ...profileChoices(profile.owner), [profile.key]: object(profileChoices(profile.template)) }),
    ])), Object.keys(defaultChoiceSchemas)),
    applications: { ...applications, additionalProperties: {
      ...app, allOf: Object.entries({ "react-client": clientDeclaration, "node-server": serverDeclaration }).map(([id, architecture]) => ({
        if: { properties: { profile: { properties: { id: { const: id } } } } },
        then: { properties: { architecture } },
      })),
    } },
    packages: { ...packages, additionalProperties: replace(pkgEntry, { architecture: packageDeclaration }, []) },
  },
} satisfies DeclarationSchema;
