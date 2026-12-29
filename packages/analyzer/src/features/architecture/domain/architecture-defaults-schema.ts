import { catalog } from "#src/features/architecture/domain/catalog-data.js";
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

const clientDeclaration = replace(client, { ...clientOwner, featureDefaults: object(reactTemplate),
  features: { ...clientFeatures, patternProperties: { [FEATURE_NAME_PATTERN]: reactUnit } },
}, ["extensions", "decisions"]);
const serverDeclaration = replace(server, { ...choices(server), moduleDefaults: object(serverTemplate),
  modules: { ...serverModules, additionalProperties: serverUnit },
}, ["extensions", "decisions"]);
// Package conditionals depend on inherited values. They run against the full projection.
const packageDeclaration = object({ ...choices(pkg), featureDefaults: object(packageTemplate),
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
      id, object({ ...profile.owner, [profile.key]: object(profile.template) }),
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
