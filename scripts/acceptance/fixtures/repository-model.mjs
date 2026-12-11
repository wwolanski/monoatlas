import {
  materializeArchitecture,
  materializeRepositoryConfig,
  repositoryConfigurationCatalog,
  repositoryModelConfigSchema,
  createServerArchitecture,
} from "@monoatlas/analyzer/architecture";

const copy = (value) => structuredClone(value);
const manifestPath = (root) => root === "." ? "package.json" : `${root}/package.json`;
const materializedDefaults = materializeRepositoryConfig();
const toolingFields = Object.keys(repositoryModelConfigSchema.properties.tooling.properties)
  .filter((field) => Object.hasOwn(materializedDefaults.tooling, field));
const toolingDefaults = Object.fromEntries(toolingFields.map((field) => [field, copy(materializedDefaults.tooling[field])]));
const packagePolicy = {
  enabled: true,
  layout: repositoryConfigurationCatalog.defaults.packagePolicy.defaultLayout,
  layers: copy(repositoryConfigurationCatalog.packageLayers),
  sourceEntrypoints: [],
  allowedDependencies: null,
  enforcePublicImports: true,
  typeLocality: repositoryConfigurationCatalog.defaults.packagePolicy.typeLocality,
};

const clientArchitecture = (units = ["orders"]) =>
  materializeArchitecture({ version: 2 }, { featureNames: units });

export function repositoryModelConfig({
  apps = [
    { id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: ["orders"] },
    { id: "admin", workspaceId: "admin", root: "apps/admin", units: ["orders"] },
  ],
  servers = [
    { id: "api", workspaceId: "api", root: "services/api", units: ["orders"] },
    { id: "worker", workspaceId: "worker", root: "services/worker", units: ["orders"] },
  ],
  packages = [
    { id: "contracts", workspaceId: "contracts", root: "packages/contracts", name: "@example/contracts", capabilities: ["browser", "node"] },
    { id: "domain", workspaceId: "domain", root: "packages/domain", name: "@example/domain", capabilities: ["node"] },
  ],
  unmanaged = [{ id: "misc", workspaceId: "misc", root: "misc", reason: "Outside managed architecture." }],
  tooling = toolingDefaults,
} = {}) {
  const workspaces = {};
  const applications = {};
  const packageEntries = {};
  const unmanagedEntries = {};

  for (const app of apps) {
    workspaces[app.workspaceId] = { root: app.root, manifest: manifestPath(app.root) };
    applications[app.id] = {
      workspaceId: app.workspaceId,
      profile: { id: "react-client", version: 1 },
      units: [...app.units],
      architecture: clientArchitecture(app.units),
      testing: null,
      scaffolding: null,
      rules: {},
    };
  }

  for (const server of servers) {
    workspaces[server.workspaceId] = { root: server.root, manifest: manifestPath(server.root) };
    applications[server.id] = {
      workspaceId: server.workspaceId,
      profile: { id: "node-server", version: 1 },
      units: [...server.units],
      architecture: createServerArchitecture({ units: server.units }),
      testing: null,
      scaffolding: null,
      rules: {},
    };
  }

  for (const pkg of packages) {
    workspaces[pkg.workspaceId] = { root: pkg.root, manifest: manifestPath(pkg.root) };
    packageEntries[pkg.id] = {
      workspaceId: pkg.workspaceId,
      name: pkg.name,
      capabilities: [...pkg.capabilities],
      policy: copy(packagePolicy),
    };
  }

  for (const entry of unmanaged) {
    workspaces[entry.workspaceId] = { root: entry.root, manifest: manifestPath(entry.root) };
    unmanagedEntries[entry.id] = { workspaceId: entry.workspaceId, reason: entry.reason };
  }

  return {
    catalogVersion: repositoryConfigurationCatalog.version,
    workspaces,
    applications,
    packages: packageEntries,
    unmanaged: unmanagedEntries,
    tooling: copy(tooling),
  };
}
