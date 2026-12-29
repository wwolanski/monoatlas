import { httpDecisionKeys, packageDecisionKeys, packageExtensionKeys, serverExtensionKeys } from "#src/features/architecture/domain/architecture-choice-ids.js";
import { fastifyConfigSchema } from "#src/features/architecture/domain/fastify-config.js";
import { httpRuntimeOptionsSchema } from "#src/features/architecture/domain/http-runtime-options.js";
import { portableArchitectureSchema } from "#src/features/architecture/domain/portable-architecture.js";
import { repeatedPackageLayers } from "#src/features/architecture/domain/repository-config-schema.js";
import { repositoryModelConfigSchema } from "#src/features/architecture/domain/repository-model-schema.js";
import { architectureConfigSchema } from "#src/features/architecture/domain/schema.js";
import { serverArchitectureSchema } from "#src/features/architecture/domain/server-architecture.js";

const architectureVersion = 3;
type Keys = Readonly<Record<string, string>>;

const object = <T extends object>(properties: T, required: readonly string[] = Object.keys(properties)) =>
  ({ type: "object", additionalProperties: false, properties, required } as {
    type: string; additionalProperties: false; properties: T & Record<string, object>; required: readonly string[];
    if?: object; then?: object; else?: object; allOf?: object[];
  });
const nullable = (schema: unknown) => ({ anyOf: [schema, { type: "null" }] });
const select = <T extends object>(source: T, keys: readonly string[]) => Object.fromEntries(keys.map((key) => [key, source[key as keyof T]]));
const keyed = <T extends object>(source: T, keys: Keys) => Object.fromEntries(Object.entries(keys).map(([id, field]) => [id, source[field as keyof T]]));

const applications = repositoryModelConfigSchema.properties.applications;
const packages = repositoryModelConfigSchema.properties.packages;
const applicationProperties = applications.additionalProperties.properties;
const packageProperties = packages.additionalProperties.properties;
const serverProperties = serverArchitectureSchema.properties;
const clientProperties = architectureConfigSchema.properties;
const packagePolicy = packageProperties.policy.properties;
const layoutDecisionId = "ports-and-adapters-layout";

const clientFeaturePattern = clientProperties.features.patternProperties["^[a-zA-Z][a-zA-Z0-9_-]*$"];
const clientFeatures = {
  ...clientProperties.features,
  patternProperties: {
    ...clientProperties.features.patternProperties,
    "^[a-zA-Z][a-zA-Z0-9_-]*$": {
      ...clientFeaturePattern,
      properties: {
        ...clientFeaturePattern.properties,
        decisions: {
          ...clientFeaturePattern.properties.decisions,
          required: clientFeaturePattern.properties.decisions.required.filter((id: string) => id !== layoutDecisionId),
        },
      },
    },
  },
};

const httpFields = select(fastifyConfigSchema.properties, fastifyConfigSchema.required.filter((key: string) => key !== "options"));
const serverHttp = object({ ...httpFields, engine: { const: "fastify" }, decisions: object({
  ...keyed(httpRuntimeOptionsSchema.properties, httpDecisionKeys), "openapi-import": nullable(fastifyConfigSchema.properties.openapi),
}) });
serverHttp.properties.routeCoverage = fastifyConfigSchema.properties.routeCoverage;

const clientOwner = object({ ...select(clientProperties, ["profile", "version", "blueprint", "layers", "extensions"]),
  decisions: object({ ...clientProperties.decisions.properties, transport: applicationProperties.transport, "named-exports": applicationProperties.namedExports },
    clientProperties.decisions.required.filter((id: string) => id !== layoutDecisionId)),
  features: clientFeatures,
});

const serverUnit = object({ extensions: object({ "ports-and-adapters": serverProperties.modules.additionalProperties.properties.portsAndAdapters }),
  decisions: object({ storage: serverProperties.modules.additionalProperties.properties.storage,
    "planned-storage": serverProperties.modules.additionalProperties.properties.plannedStorage,
    "storage-binding": serverProperties.modules.additionalProperties.properties.storageBinding,
    "ports-and-adapters-layout": serverProperties.modules.additionalProperties.properties.portsAndAdaptersLayout,
    portable: nullable(portableArchitectureSchema) }, ["portable"]) });
const { units: moduleDirectorySchema, ...serverDirectorySchemas } = serverProperties.directories.properties;
const serverOwner = object({ ...select(serverProperties, ["profile", "version", "layers", "entries"]),
  directories: object({ ...serverDirectorySchemas, modules: moduleDirectorySchema }),
  extensions: object({ ...Object.fromEntries(Object.entries(serverExtensionKeys).map(([id, field]) => [id, nullable(serverProperties[field])])),
    http: nullable(serverHttp) }),
  decisions: object({ "named-exports": applicationProperties.namedExports, "typed-switch-exhaustiveness": serverProperties.typedSwitchExhaustiveness }, []), modules: { ...serverProperties.modules, additionalProperties: serverUnit },
});

const packageFeature = object({
  extensions: object({ "ports-and-adapters": packagePolicy.portsAndAdapters }),
  decisions: object({ [layoutDecisionId]: packagePolicy.portsAndAdaptersLayout,
    "public-entries": packagePolicy.features.additionalProperties.properties.publicEntries,
    "typed-switch-exhaustiveness": packagePolicy.features.additionalProperties.properties.typedSwitchExhaustiveness,
    portable: nullable(portableArchitectureSchema) }, [layoutDecisionId, "portable"]),
});
packageFeature.if = { properties: { extensions: { properties: { "ports-and-adapters": { const: true } } } } };
packageFeature.then = { properties: { decisions: { properties: { [layoutDecisionId]: { enum: ["flat", "directional"] } } } } };
packageFeature.else = { properties: { decisions: { properties: { [layoutDecisionId]: { type: "null" } } } } };
const packageOwner = object({
  features: { ...packagePolicy.features, additionalProperties: packageFeature },
  extensions: object(keyed(packagePolicy, packageExtensionKeys),
  Object.keys(packageExtensionKeys).filter((id: string) => id !== "ports-and-adapters")),
  decisions: object({ ...keyed(packagePolicy, packageDecisionKeys), facade: nullable(packagePolicy.facade),
    portable: nullable(portableArchitectureSchema),
    "typed-switch-exhaustiveness": packagePolicy.typedSwitchExhaustiveness,
    "shared-layers": nullable(packagePolicy.sharedLayers),
    contract: nullable(packageProperties.contract) },
    [...Object.keys(packageDecisionKeys).filter((id: string) => !["ports-and-adapters-layout", "shared-layers"].includes(id)), "facade", "portable", "contract"]) }, ["extensions", "decisions"]);
packageOwner.allOf = [{
  if: { properties: { decisions: { properties: { layout: { const: "feature-layered" } }, required: ["layout"] } } },
  then: { required: ["features"], properties: { extensions: { properties: { "package-policy": { const: true } } },
    decisions: { properties: { layers: repeatedPackageLayers } }, features: { minProperties: 1 } } },
  else: { properties: { features: { additionalProperties: { properties: { decisions: { not: { required: ["public-entries"] } } } } } } },
}];
packageOwner.if = { properties: {
  extensions: { properties: { "ports-and-adapters": { const: true } }, required: ["ports-and-adapters"] },
}, required: ["extensions"] };
packageOwner.then = { properties: {
  extensions: { properties: { "package-policy": { const: true } } },
  decisions: { properties: { layout: { const: "layered" }, [layoutDecisionId]: { enum: ["flat", "directional"] } },
    required: [layoutDecisionId] },
} };
packageOwner.else = { properties: { decisions: { properties: { [layoutDecisionId]: { type: "null" } } } } };

export const ownerArchitectureSchemas = Object.freeze({ "react-client": clientOwner, "node-server": serverOwner, package: packageOwner });

const applicationSchema = {
  ...object({ ...select(applicationProperties, applications.additionalProperties.required.filter((key: string) => key !== "units")),
    architecture: { type: "object" } }),
  allOf: Object.entries({ "react-client": clientOwner, "node-server": serverOwner }).map(([id, architecture]) => ({
    if: { properties: { profile: { properties: { id: { const: id } } } } },
    then: { properties: { architecture } },
  })),
};

export const authoredRepositoryConfigSchema = {
  ...repositoryModelConfigSchema,
  required: [...repositoryModelConfigSchema.required, "architectureVersion"],
  properties: { ...repositoryModelConfigSchema.properties, architectureVersion: { const: architectureVersion },
    applications: { ...applications, additionalProperties: applicationSchema },
    packages: { ...packages, additionalProperties: object({ ...select(packageProperties, ["workspaceId", "name", "capabilities"]),
      architecture: packageOwner, scaffolding: packageProperties.scaffolding }, ["workspaceId", "name", "capabilities", "architecture"]) },
  },
};
