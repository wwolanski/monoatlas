import { httpDecisionKeys } from "#src/features/architecture/domain/architecture-choice-ids.js";
import { validateDeclarations } from "#src/features/architecture/domain/declaration-validation.js";
import { authoredFastifyDeclaration, fastifyConfigSchema } from "#src/features/architecture/domain/fastify-config.js";
import { httpRuntimeOptionsSchema } from "#src/features/architecture/domain/http-runtime-options.js";
import { repositoryModelConfigSchema } from "#src/features/architecture/domain/repository-model-schema.js";
import { architectureConfigSchema } from "#src/features/architecture/domain/schema.js";
import { serverArchitectureSchema } from "#src/features/architecture/domain/server-architecture.js";

const architectureVersion = 2;

// The same IDs identify authored choices, their schema and public inspection results.
export const serverExtensionKeys = Object.freeze({ http: "fastify", logging: "logging", schedule: "schedule", workers: "workers" });
export const packageExtensionKeys = Object.freeze({ "package-policy": "enabled", "public-imports": "enforcePublicImports", "type-locality": "typeLocality", "ports-and-adapters": "portsAndAdapters" });
export const packageDecisionKeys = Object.freeze({ layout: "layout", layers: "layers", "source-entrypoints": "sourceEntrypoints",
  "allowed-dependencies": "allowedDependencies", "ports-and-adapters-layout": "portsAndAdaptersLayout" });

const object = (properties, required = Object.keys(properties)) => ({ type: "object", additionalProperties: false, properties, required });
const nullable = (schema) => ({ anyOf: [schema, { type: "null" }] });
const select = (source, keys) => Object.fromEntries(keys.map((key) => [key, source[key]]));
const keyed = (source, keys) => Object.fromEntries(Object.entries(keys).map(([id, field]) => [id, source[field]]));
const project = (source, keys) => Object.fromEntries(Object.entries(keys).map(([id, field]) => [field, source[id]]));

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
          required: clientFeaturePattern.properties.decisions.required.filter((id) => id !== layoutDecisionId),
        },
      },
    },
  },
};

const httpFields = select(fastifyConfigSchema.properties, fastifyConfigSchema.required.filter((key) => key !== "options"));
const serverHttp = object({ ...httpFields, engine: { const: "fastify" }, decisions: object({
  ...keyed(httpRuntimeOptionsSchema.properties, httpDecisionKeys), "openapi-import": nullable(fastifyConfigSchema.properties.openapi),
}) });
serverHttp.properties.routeCoverage = fastifyConfigSchema.properties.routeCoverage;

const clientOwner = object({ ...select(clientProperties, ["profile", "version", "blueprint", "layers", "extensions"]),
  decisions: object({ ...clientProperties.decisions.properties, transport: applicationProperties.transport },
    clientProperties.decisions.required.filter((id) => id !== layoutDecisionId)),
  features: clientFeatures,
});

const serverUnit = object({ extensions: object({ "ports-and-adapters": serverProperties.modules.additionalProperties.properties.portsAndAdapters }),
  decisions: object({ storage: serverProperties.modules.additionalProperties.properties.storage,
    "ports-and-adapters-layout": serverProperties.modules.additionalProperties.properties.portsAndAdaptersLayout }, []) });
const { units: moduleDirectorySchema, ...serverDirectorySchemas } = serverProperties.directories.properties;
const serverOwner = object({ ...select(serverProperties, ["profile", "version", "layers", "entries"]),
  directories: object({ ...serverDirectorySchemas, modules: moduleDirectorySchema }),
  extensions: object({ ...Object.fromEntries(Object.entries(serverExtensionKeys).map(([id, field]) => [id, nullable(serverProperties[field])])),
    http: nullable(serverHttp) }),
  decisions: object({}), modules: { ...serverProperties.modules, additionalProperties: serverUnit },
});

const packageFeature = object({
  extensions: object({ "ports-and-adapters": packagePolicy.portsAndAdapters }),
  decisions: object({ [layoutDecisionId]: packagePolicy.portsAndAdaptersLayout }),
});
const packageOwner = object({
  features: { ...packagePolicy.features, additionalProperties: packageFeature },
  extensions: object(keyed(packagePolicy, packageExtensionKeys),
  Object.keys(packageExtensionKeys).filter((id) => id !== "ports-and-adapters")),
  decisions: object({ ...keyed(packagePolicy, packageDecisionKeys), contract: nullable(packageProperties.contract) },
    [...Object.keys(packageDecisionKeys).filter((id) => id !== "ports-and-adapters-layout"), "contract"]) }, ["extensions", "decisions"]);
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
  ...object({ ...select(applicationProperties, applications.additionalProperties.required.filter((key) => key !== "units")),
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

export const hasAuthoredArchitecture = (config) => config !== null && typeof config === "object" && Object.hasOwn(config, "architectureVersion");

export function authoredHttpArchitecture(config) {
  const { options, openapi, ...declaration } = authoredFastifyDeclaration(config);
  return { ...declaration, engine: "fastify", decisions: { ...keyed(options, httpDecisionKeys), "openapi-import": openapi ?? null } };
}

function projectHttpArchitecture({ decisions, ...declaration }) {
  delete declaration.engine;
  return { ...declaration, options: project(decisions, httpDecisionKeys),
    ...(decisions["openapi-import"] === null ? {} : { openapi: decisions["openapi-import"] }) };
}

function authoredApplication({ architecture, transport, ...application }) {
  delete application.units;
  if (application.profile.id === "react-client") {
    return { ...application, architecture: { ...architecture, decisions: { ...architecture.decisions, ...(transport ? { transport } : {}) } } };
  }
  const { fastify, logging, schedule, workers, modules, directories, ...owner } = architecture;
  const { units: moduleDirectory, ...otherDirectories } = directories;
  const authoredModules = Object.fromEntries(Object.entries(modules).map(([id, { portsAndAdapters, portsAndAdaptersLayout, storage }]) => [id,
    { extensions: { "ports-and-adapters": portsAndAdapters }, decisions: {
      ...(storage === undefined ? {} : { storage }),
      ...(portsAndAdaptersLayout === undefined ? {} : { "ports-and-adapters-layout": portsAndAdaptersLayout }),
    } }]));
  return { ...application, architecture: { ...owner, directories: { ...otherDirectories, modules: moduleDirectory }, modules: authoredModules, decisions: {},
    extensions: { http: fastify ? authoredHttpArchitecture(fastify) : null, logging: logging ?? null, schedule: schedule ?? null, workers: workers ?? null } } };
}

function projectApplication({ architecture, ...application }) {
  if (application.profile.id === "react-client") {
    const { transport, ...decisions } = architecture.decisions;
    if (!Object.hasOwn(decisions, layoutDecisionId)) {
      decisions[layoutDecisionId] = architecture.extensions["ports-and-adapters"] ? "flat" : null;
    }
    const features = Object.fromEntries(Object.entries(architecture.features).map(([name, feature]) => {
      const { extensions, ...definition } = feature;
      const featureDecisions = { ...definition.decisions };
      if (!Object.hasOwn(featureDecisions, layoutDecisionId)) {
        const enabled = extensions["ports-and-adapters"] ?? architecture.extensions["ports-and-adapters"];
        const inheritedLayout = architecture.extensions["ports-and-adapters"]
          ? decisions[layoutDecisionId] : null;
        featureDecisions[layoutDecisionId] = enabled ? inheritedLayout ?? "flat" : null;
      }
      return [name, { ...definition, extensions, decisions: featureDecisions }];
    }));
    return { ...application, units: Object.keys(architecture.features).sort(), ...(transport ? { transport } : {}),
      architecture: { ...architecture, decisions, features } };
  }
  const { modules: authoredModules, extensions, directories, ...owner } = architecture;
  delete owner.decisions;
  const { modules: moduleDirectory, ...otherDirectories } = directories;
  const runtime = project(Object.fromEntries(Object.entries(extensions).map(([id, value]) => [id,
    id === "http" && value !== null ? projectHttpArchitecture(value) : value])), serverExtensionKeys);
  const modules = Object.fromEntries(Object.entries(authoredModules).map(([id, module]) => [id,
    { portsAndAdapters: module.extensions["ports-and-adapters"],
      ...(module.decisions.storage === undefined ? {} : { storage: module.decisions.storage }),
      ...(module.decisions["ports-and-adapters-layout"] === undefined ? {} : { portsAndAdaptersLayout: module.decisions["ports-and-adapters-layout"] }),
    }]));
  return { ...application, units: Object.keys(modules).sort(),
    architecture: { ...owner, directories: { ...otherDirectories, units: moduleDirectory }, modules,
      ...Object.fromEntries(Object.entries(runtime).filter(([, value]) => value !== null)) } };
}

export function authorOwnerArchitecture(profile, architecture, transport) {
  return authoredApplication({ profile: { id: profile }, architecture, transport }).architecture;
}

export function projectOwnerArchitecture(profile, architecture) {
  const { architecture: projected, transport } = projectApplication({ profile: { id: profile }, architecture });
  return { architecture: projected, ...(transport === undefined ? {} : { transport }) };
}

function authoredPackage({ contract, policy, ...owner }) {
  const extensions = keyed(policy, packageExtensionKeys);
  const decisions = keyed(policy, packageDecisionKeys);
  if (policy.portsAndAdapters === undefined) delete extensions["ports-and-adapters"];
  if (policy.portsAndAdaptersLayout === undefined) delete decisions["ports-and-adapters-layout"];
  const features = policy.features && mapOwners(policy.features, (item) => ({
    extensions: { "ports-and-adapters": item.portsAndAdapters },
    decisions: { [layoutDecisionId]: item.portsAndAdaptersLayout },
  }));
  return { ...owner, architecture: { extensions, ...(features ? { features } : {}),
    decisions: { ...decisions, contract: contract ?? null } } };
}

function projectPackage({ architecture, ...owner }) {
  return { ...owner, ...projectPackageArchitecture(architecture) };
}

export function projectPackageArchitecture(architecture) {
  const { extensions, decisions } = architecture;
  const policy = { ...project(extensions, packageExtensionKeys), ...project(decisions, packageDecisionKeys) };
  if (!Object.hasOwn(extensions, "ports-and-adapters")) delete policy.portsAndAdapters;
  if (!Object.hasOwn(decisions, "ports-and-adapters-layout")) delete policy.portsAndAdaptersLayout;
  if (architecture.features) policy.features = mapOwners(architecture.features, (item) => ({
    portsAndAdapters: item.extensions["ports-and-adapters"], portsAndAdaptersLayout: item.decisions[layoutDecisionId],
  }));
  return { policy,
    ...(decisions.contract === null ? {} : { contract: decisions.contract }) };
}

function mapOwners(entries, convert) {
  return Object.fromEntries(Object.entries(entries).map(([id, entry]) => [id, convert(entry)]));
}

/** Use this at persistence boundaries; analysis consumes profile projections of the same choices. */
export function authorRepositoryConfiguration(config) {
  if (hasAuthoredArchitecture(config)) {
    const authored = structuredClone(config);
    for (const application of Object.values(authored.applications ?? {})) {
      if (application.profile?.id !== "react-client" || !application.architecture) continue;
      const { architecture } = application;
      if (architecture.decisions && typeof architecture.decisions === "object" && !Array.isArray(architecture.decisions) &&
          !Object.hasOwn(architecture.decisions, layoutDecisionId)) {
        architecture.decisions[layoutDecisionId] = architecture.extensions?.["ports-and-adapters"] ? "flat" : null;
      }
      const inheritedLayout = architecture.extensions?.["ports-and-adapters"]
        ? architecture.decisions?.[layoutDecisionId] : null;
      for (const feature of Object.values(architecture.features ?? {})) {
        if (!feature.decisions || typeof feature.decisions !== "object" || Array.isArray(feature.decisions) ||
            Object.hasOwn(feature.decisions, layoutDecisionId)) continue;
        const enabled = feature.extensions?.["ports-and-adapters"] ?? architecture.extensions?.["ports-and-adapters"];
        feature.decisions[layoutDecisionId] = enabled ? inheritedLayout ?? "flat" : null;
      }
    }
    return authored;
  }
  const { applications: applicationEntries, packages: packageEntries, ...root } = structuredClone(config);
  return { architectureVersion, ...root, applications: mapOwners(applicationEntries, authoredApplication), packages: mapOwners(packageEntries, authoredPackage) };
}

/** Translate a structurally validated declaration into existing profile inputs. */
export function projectRepositoryArchitecture({ applications: applicationEntries, packages: packageEntries, ...root }) {
  delete root.architectureVersion;
  return { ...root, applications: mapOwners(applicationEntries, projectApplication), packages: mapOwners(packageEntries, projectPackage) };
}

export function validateAuthoredArchitecture(config) {
  return validateDeclarations(authoredRepositoryConfigSchema, config);
}

const idFor = (keys, field) => Object.keys(keys).find((id) => keys[id] === field);

/** Locate a profile-model field in the authored document, including nested option patches. */
export function authoredConfigurationPath(keys) {
  const [collection, id, container, field, entry, choice, ...rest] = keys;
  if (collection === "applications" && id !== undefined) {
    const root = [collection, id, "architecture"];
    if (container === "transport") return [...root, "decisions", "transport", ...keys.slice(3)];
    if (container !== "architecture") return keys;
    if (field === "directories" && entry === "units") return [...root, "directories", "modules", ...keys.slice(5)];
    if (field === "modules") {
      if (choice === "portsAndAdapters") return [...root, "modules", entry, "extensions", "ports-and-adapters", ...rest];
      if (choice === "storage") return [...root, "modules", entry, "decisions", "storage", ...rest];
      if (choice === "portsAndAdaptersLayout") return [...root, "modules", entry, "decisions", "ports-and-adapters-layout", ...rest];
      return keys;
    }
    const extension = idFor(serverExtensionKeys, field);
    if (!extension) return keys;
    const target = [...root, "extensions", extension];
    if (extension === "http" && entry === "options") return [...target, "decisions", ...(choice === undefined ? [] : [idFor(httpDecisionKeys, choice) ?? choice]), ...rest];
    if (extension === "http" && entry === "openapi") return [...target, "decisions", "openapi-import", ...keys.slice(5)];
    return [...target, ...keys.slice(4)];
  }
  if (collection === "packages" && id !== undefined) {
    const root = [collection, id, "architecture"];
    if (container === "contract") return [...root, "decisions", "contract", ...keys.slice(3)];
    if (container !== "policy") return keys;
    if (field === undefined) return root;
    if (field === "features") {
      const prefix = [...root, "features"];
      if (choice === "portsAndAdapters") return [...prefix, entry, "extensions", "ports-and-adapters", ...rest];
      if (choice === "portsAndAdaptersLayout") return [...prefix, entry, "decisions", layoutDecisionId, ...rest];
      return [...prefix, ...keys.slice(4)];
    }
    const extension = idFor(packageExtensionKeys, field);
    return [...root, extension ? "extensions" : "decisions", extension ?? idFor(packageDecisionKeys, field) ?? field, ...keys.slice(4)];
  }
  return keys;
}
