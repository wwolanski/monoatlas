import {
  materializeArchitecture,
  materializeRepositoryConfig,
  repositoryModelConfigSchema,
  createServerArchitecture,
} from "@repoatlas/analyzer/architecture";

const copy = (value) => structuredClone(value);
const toolingFields = Object.keys(repositoryModelConfigSchema.properties.tooling.properties);
const materializedDefaults = materializeRepositoryConfig();
const toolingDefaults = Object.fromEntries(toolingFields.map((field) => [field, copy(materializedDefaults[field])]));
const packagePolicy = materializeRepositoryConfig({ packagePolicy: { packages: { fixture: {} } } })
  .packagePolicy.packages.fixture;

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
    workspaces[app.workspaceId] = { root: app.root, manifest: `${app.root}/package.json` };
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
    workspaces[server.workspaceId] = { root: server.root, manifest: `${server.root}/package.json` };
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
    workspaces[pkg.workspaceId] = { root: pkg.root, manifest: `${pkg.root}/package.json` };
    packageEntries[pkg.id] = {
      workspaceId: pkg.workspaceId,
      name: pkg.name,
      capabilities: [...pkg.capabilities],
      policy: copy(packagePolicy),
    };
  }

  for (const entry of unmanaged) {
    workspaces[entry.workspaceId] = { root: entry.root, manifest: `${entry.root}/package.json` };
    unmanagedEntries[entry.id] = { workspaceId: entry.workspaceId, reason: entry.reason };
  }

  return {
    configVersion: 2,
    catalogVersion: 1,
    workspaces,
    applications,
    packages: packageEntries,
    unmanaged: unmanagedEntries,
    tooling: copy(tooling),
  };
}

export function legacyClientConfig({ root = "client", featureNames = ["orders"], packagePath = null } = {}) {
  const packages = packagePath ? { packages: { example: {} } } : {};
  return materializeRepositoryConfig({
    applications: { client: { kind: "react-client", root } },
    architecture: { version: 2 },
    paths: { packages: packagePath },
    packagePolicy: { packages },
  }, { featureNames });
}
