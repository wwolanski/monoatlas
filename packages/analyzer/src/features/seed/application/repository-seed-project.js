import { canonicalJson } from "#src/features/architecture/domain/canonical-json.js";
import { configureInventoryReservationExample } from "#src/features/architecture/domain/inventory-reservation-system.js";
import { authoredConfigurationPath, authorOwnerArchitecture, authorRepositoryConfiguration, projectRepositoryArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import { matchesPathGlob } from "#src/features/architecture/domain/path-glob.js";
import { createRepositoryDesign, readRepositoryDesign } from "#src/features/architecture/domain/repository-design.js";
import { normalizeScaffolding } from "#src/features/architecture/domain/scaffolding.js";
import { seedContentFingerprint, seedDataFingerprint } from "#src/features/architecture/domain/seed-fingerprint.js";
import { validateServerSeedRuntimePaths } from "#src/features/architecture/domain/server-seed.js";

const lexical = (left, right) => left < right ? -1 : left > right ? 1 : 0;
const same = (left, right) => canonicalJson(left) === canonicalJson(right);

function assertOperations(operations) {
  for (const name of ["createClientSeedProject", "createServerArchitecture", "createServerSeedProject", "renderPackageBlueprint",
    "renderSystemSeed", "createInventoryServerEntries", "createInventoryReservationTestEntry", "createInventoryReservationE2EEntries",
    "createInventoryClientEntries", "composeRepositorySeed"]) {
    if (typeof operations?.[name] !== "function") throw new TypeError("Repository seed operations require " + name + ".");
  }
}

function ownerRecords(config) {
  return [
    ...Object.entries(config.applications).map(([id, app]) => ({ kind: app.profile.id === "node-server" ? "server" : "application",
      id, workspaceId: app.workspaceId, root: config.workspaces[app.workspaceId].root, profile: app.profile.id, app })),
    ...Object.entries(config.packages).map(([id, pkg]) => ({ kind: "package", id, workspaceId: pkg.workspaceId,
      root: config.workspaces[pkg.workspaceId].root, pkg })),
  ].sort((a, b) => lexical(a.workspaceId, b.workspaceId));
}

function unsupported(field, message, remedy) {
  throw new TypeError("Repository seed does not support " + field + ": " + message + " " + remedy);
}

function validateClient(owner, operations, inventoryIntegration = null) {
  const { id, app, root } = owner;
  const scaffolding = app.scaffolding === null ? null : normalizeScaffolding(app.scaffolding);
  if (scaffolding && scaffolding.runtime !== "react-vite") unsupported("applications." + id + ".scaffolding.runtime",
    "the React renderer supports only the react-vite runtime.", "Select react-vite or add a renderer for the declared runtime.");
  const features = Object.keys(app.architecture.features || {}).sort(lexical);
  if (!same(features, [...app.units].sort(lexical))) {
    unsupported("applications." + id + ".architecture.features", "feature owners must exactly match the declared units.",
      "Edit the full feature architecture so it declares every listed unit and no unnamed feature.");
  }
  const project = operations.createClientSeedProject({ id, root, units: app.units, architecture: app.architecture,
    testing: app.testing, scaffolding, connectedInventory: Boolean(inventoryIntegration) });
  if (inventoryIntegration) {
    const transport = app.transport;
    const apiId = inventoryIntegration.operations["stock-reservation"].owner;
    if (!transport || transport.api !== apiId || !["proxy", "cors"].includes(transport.mode)) {
      unsupported("applications." + id + ".architecture.decisions.transport", "the Inventory example requires an explicit proxy or CORS transport to its declared API.",
        "Set the client transport to { api: " + JSON.stringify(apiId) + ", mode: \"proxy\" } or configure CORS on that API and select mode \"cors\".");
    }
    const corsOrigin = inventoryIntegration.apiOptions?.cors?.origin;
    if (transport.mode === "cors" && !corsOrigin) {
      unsupported("applications." + id + ".architecture.decisions.transport.mode", "direct Inventory transport requires an explicitly enabled CORS origin on its API.",
        "Enable the API CORS option with a literal origin or a named environment key.");
    }
    project.entries = operations.createInventoryClientEntries({ root, entries: project.entries,
      operations: inventoryIntegration.operations, contractsPackage: inventoryIntegration.contractsPackage, transport });
    const browserEntries = operations.createInventoryReservationE2EEntries({ root, manifestEntry: project.entries.find(({ path }) => path === "package.json"),
      clientWorkspaceName: "@monoatlas/" + id, apiWorkspaceName: "@monoatlas/" + apiId, transport, corsOrigin });
    const replaced = new Set(["playwright.config.js", ...browserEntries.map(({ path }) => path)]);
    project.entries = [...project.entries.filter((entry) => !replaced.has(entry.path)), ...browserEntries];
    const server = transport.mode === "proxy" ? `  server: {
    port: Number(process.env.CLIENT_PORT ?? 5173),
    proxy: { "/api": { target: process.env.API_PROXY_TARGET ?? \`http://127.0.0.1:\${process.env.PORT ?? "3000"}\`, changeOrigin: true } },
  },` : `  server: { port: Number(process.env.CLIENT_PORT ?? 5173) },`;
    project.entries = project.entries.map((entry) => entry.path === "vite.config.js" ? { ...entry, content: entry.content.replace(
      "  esbuild: { jsx: \"automatic\" },",
      `${server}
  esbuild: { jsx: "automatic" },`,
    ).replace('import { URL, fileURLToPath } from "node:url";', 'import process from "node:process";\nimport { URL, fileURLToPath } from "node:url";') } : entry);
  } else if (app.transport) {
    unsupported("applications." + id + ".architecture.decisions.transport", "this React seed renderer does not connect to a declared API outside the Inventory system template.",
      "Use the full-system seed renderer or add an explicit transport generator.");
  }
  if (!same(project.design.architecture, authorOwnerArchitecture("react-client", app.architecture))) {
    unsupported("applications." + id + ".architecture", "the React renderer would normalize or discard part of the explicit architecture.",
      "Use the architecture generated by materializeArchitecture and keep each declared decision explicit.");
  }
  return project;
}

function validateServer(owner, operations, systemOperations = null, packageNames = {}) {
  const { id, app, root } = owner;
  const { fastify, schedule, workers } = app.architecture;
  const authoredHttp = systemOperations ? { ...fastify, routes: fastify.routes.filter(({ kind }) => kind !== "business") } : fastify;
  const serverArchitecture = { ...app.architecture, ...(authoredHttp ? { fastify: authoredHttp } : {}) };
  const project = operations.createServerSeedProject({
    apiVersion: "monoatlas.server-seed-design/v2", applicationId: id, root, starters: true,
    example: systemOperations ? false : fastify?.routes.some((route) => route.kind === "business") ?? false,
    exposeHeadRoutes: fastify?.routes.some(({ method }) => method === "HEAD") ?? true,
    architecture: authorOwnerArchitecture("node-server", serverArchitecture),
  }, { fastify: authoredHttp, schedule, workers, logging: app.architecture.logging });
  const field = firstDifference(serverArchitecture, project.architecture, ["applications", id, "architecture"]);
  if (field) unsupported(authoredConfigurationPath(field).join("."), "this declaration differs from the generated Node server.",
    "Use the conventional server layout and its declared Fastify entries and routes.");
  if (app.scaffolding !== null) unsupported("applications." + id + ".scaffolding", "server scaffolding options are not represented by the server renderer.",
    "Set scaffolding to null or use the system preset.");
  const generatedTests = project.entries.filter(({ kind, path }) => kind === "file" && path.startsWith(root + "/tests/") &&
    path.endsWith(".integration.test.ts")).map(({ path }) => path.slice(root.length + 1));
  if (systemOperations) generatedTests.push("tests/integration/stock-reservation.integration.test.ts");
  if (app.testing !== null && (!app.testing.files.length || !generatedTests.every((path) => app.testing.files.some((pattern) => matchesPathGlob(path, pattern))))) {
    unsupported("applications." + id + ".testing.files", "the generated integration tests are " + generatedTests.join(" and ") + ".",
      "Select this file or the generated tests/**/*.integration.test.ts pattern.");
  }
  if (!systemOperations) return project;
  const inventoryEntries = operations.createInventoryServerEntries({ root, architecture: app.architecture, operations: systemOperations,
    contractsPackage: packageNames.contracts, corePackage: packageNames.core });
  const testEntry = operations.createInventoryReservationTestEntry({ root });
  const generatedEntries = [...inventoryEntries, testEntry];
  const replaced = new Set(generatedEntries.map(({ path }) => path));
  return { ...project, entries: [...project.entries.filter(({ path }) => !replaced.has(path)), ...generatedEntries] };
}

function validatePackage(owner, operations) {
  const { id, pkg, root } = owner;
  if (!pkg.contract) unsupported("packages." + id + ".architecture.decisions.contract", "a package without an explicit contract has no safe generator selection.",
    "Choose a package blueprint and persist its contract before seeding.");
  if (!same(pkg.policy.sourceEntrypoints, ["src/index.ts"])) {
    unsupported(authoredConfigurationPath(["packages", id, "policy", "sourceEntrypoints"]).join("."),
      "the declared source layout conflicts with the package renderer's emitted files.",
      "Use src/index.ts or add a renderer for the declared source layout.");
  }
  const generated = operations.renderPackageBlueprint({
    name: pkg.name, blueprint: pkg.contract.kind, distribution: pkg.contract.distribution,
    examples: pkg.scaffolding?.examples ?? false, policy: pkg.policy,
  });
  if (!same(generated.contract, pkg.contract)) {
    unsupported("packages." + id + ".architecture.decisions.contract", "the declared entries do not exactly match a supported single-entry package blueprint.",
      "Use a contract returned by renderPackageBlueprint or add a renderer for the declared entries.");
  }
  if (!same(generated.capabilities, pkg.capabilities)) {
    unsupported("packages." + id + ".capabilities", "capabilities differ from the selected package blueprint.",
      "Use the capabilities returned by renderPackageBlueprint for the declared kind.");
  }
  for (const field of ["layout", "layers", "sourceEntrypoints", "portsAndAdapters", "portsAndAdaptersLayout", "features"]) {
    if (!Object.hasOwn(pkg.policy, field)) continue;
    if (!same(generated.policy[field], pkg.policy[field])) {
      unsupported(authoredConfigurationPath(["packages", id, "policy", field]).join("."), "the declared source layout conflicts with the package renderer's emitted files.",
        "Use the rendered " + field + " declaration or add a renderer for the declared source layout.");
    }
  }
  return { entries: generated.files.map((entry) => ({
    kind: "file", path: root + "/" + entry.path, content: entry.contents, technical: false,
    ...(entry.contentKind ? { contentKind: entry.contentKind } : {}),
    reason: { code: "package-blueprint", message: "Generated package entry from the explicit " + pkg.contract.kind + " contract." },
  })) };
}

function systemOwners(config) {
  const ownerByWorkspace = new Map(ownerRecords(config).map((owner) => [owner.workspaceId, {
    kind: owner.kind === "server" ? "application" : owner.kind, id: owner.id, workspaceId: owner.workspaceId,
  }]));
  return (entry) => {
    const owner = [...Object.entries(config.workspaces)].sort((a, b) => b[1].root.length - a[1].root.length)
      .find(([, workspace]) => entry.path === workspace.root || entry.path.startsWith(workspace.root + "/"));
    return owner ? [ownerByWorkspace.get(owner[0])] : [...ownerByWorkspace.values()];
  };
}

function firstDifference(actual, expected, path = []) {
  if (same(actual, expected)) return null;
  if (actual && expected && typeof actual === "object" && typeof expected === "object") {
    for (const key of new Set([...Object.keys(expected), ...Object.keys(actual)])) {
      const field = firstDifference(actual[key], expected[key], [...path, key]);
      if (field) return field;
    }
  }
  return path;
}

function validateInventorySystemConfig(config) {
  const { system } = config;
  const client = config.applications.client;
  if (!client?.architecture.features?.inventory?.extensions?.["backend-integration"]) {
    unsupported("applications.client.architecture.features.inventory.extensions.backend-integration",
      "the client declares inventory as an API contract.", "Enable backend integration for the inventory feature.");
  }
  if (!client.scaffolding?.selection.examples.some(({ id, owner }) => id === "inventory-reservation" && owner === "inventory")) {
    unsupported("applications.client.scaffolding.selection.examples", "the inventory contract requires the stock reservation example.",
      "Select Inventory reservation for the inventory feature.");
  }
  const expected = configureInventoryReservationExample({ ...config, system: undefined });
  const field = firstDifference(system, expected.system, ["system"]);
  if (field) unsupported(field.join("."), "the inventory example cannot implement this declaration.", "Use the supplied stock contract or implement a renderer for the additional behavior.");
  const apiRoutes = config.applications.api.architecture.fastify?.routes;
  const expectedRoutes = expected.applications.api.architecture.fastify.routes;
  const routeField = firstDifference(apiRoutes, expectedRoutes, ["applications", "api", "architecture", "extensions", "http", "routes"]);
  if (routeField) unsupported(routeField.join("."), "the route declarations differ from the stock API implementation.", "Align their schemas, methods and paths with the inventory operations.");
}

function renderSystemProject(config, operations) {
  const api = config.applications.api;
  if (api?.profile.id === "node-server") validateServerSeedRuntimePaths(api.architecture);
  const systemDesign = { apiVersion: "monoatlas.system-seed-design/v3", applications: {
    api: { architecture: authorOwnerArchitecture("node-server", api.architecture) },
    client: { architecture: authorOwnerArchitecture("react-client", config.applications.client.architecture,
      config.applications.client.transport) },
  }, exposeHeadRoutes: api?.architecture?.fastify?.routes.some(({ method }) => method === "HEAD") ?? true };
  const rendered = operations.renderSystemSeed(systemDesign);
  // These controls configure analysis of the emitted sources. They do not select runtime templates.
  const expected = projectRepositoryArchitecture(rendered.config);
  if (config.externalPackages) expected.externalPackages = config.externalPackages;
  else delete expected.externalPackages;
  expected.tooling.rules = config.tooling.rules;
  for (const [id, app] of Object.entries(expected.applications)) {
    if (config.applications[id]) app.rules = config.applications[id].rules;
  }
  if (api && same([...api.units].sort(), [...expected.applications.api.units].sort())) expected.applications.api.units = api.units;
  for (const [id, pkg] of Object.entries(expected.packages)) {
    if (!config.packages[id]) continue;
    for (const key of ["enabled", "allowedDependencies", "enforcePublicImports", "typeLocality"]) pkg.policy[key] = config.packages[id].policy[key];
  }
  const field = firstDifference(config, expected);
  if (field) unsupported(authoredConfigurationPath(field).join("."), "the Notes system template cannot emit this declaration.",
    "Review this field in the architecture contract.");
  const ownersFor = systemOwners(config);
  const entries = rendered.entries.map((entry) => {
    const repositoryOwners = ownersFor(entry);
    if (entry.kind !== "file") return { ...entry, repositoryOwners };
    const content = entry.path === ".monoatlas/config.yaml" ? canonicalJson(authorRepositoryConfiguration(config), 2) + "\n" : entry.content;
    return { ...entry, content, repositoryOwners, contentFingerprint: seedContentFingerprint(content) };
  });
  return { apiVersion: "monoatlas.seed-project/v1", design: createRepositoryDesign(config), config: authorRepositoryConfiguration(config),
    architecture: { profile: "full-system", version: 1 }, entries,
    fingerprint: seedDataFingerprint(entries) };
}

/** Render an authored repository design using the same owner renderers as the individual seed APIs. */
export function createRepositorySeedProject(input, operations) {
  assertOperations(operations);
  const config = readRepositoryDesign(input);
  const hasInventoryExample = Boolean(config.system?.contracts.inventory || config.system?.operations["stock-reservation"]);
  if (config.system !== undefined && !hasInventoryExample) return renderSystemProject(config, operations);
  if (hasInventoryExample) validateInventorySystemConfig(config);
  const technical = Object.entries(config.technical ?? {});
  if (technical.length) {
    const [id, owner] = technical[0];
    unsupported("technical." + id, "the technical workspace " + config.workspaces[owner.workspaceId].root + " has no seed renderer.",
      "Inspect its declared contract separately or author a seed design containing only supported owners.");
  }
  const unmanaged = Object.entries(config.unmanaged);
  if (unmanaged.length) {
    const [id, owner] = unmanaged[0];
    unsupported("unmanaged." + id, "there is no generator for the declared workspace " + config.workspaces[owner.workspaceId].root + ".",
      "Remove the unmanaged declaration or assign that workspace to a supported application or explicit package contract.");
  }
  let stock = null;
  if (hasInventoryExample) {
    const contracts = config.packages[config.system.contracts.inventory.owner];
    const core = config.packages.core;
    if (!contracts?.scaffolding?.examples || core?.contract?.kind !== "pure" || !core.scaffolding?.examples) {
      unsupported("packages", "stock reservations use example exports from the contracts and core packages.",
        "Enable examples on the inventory contract package and the pure core package.");
    }
    const apiId = config.system.operations["stock-reservation"].owner;
    stock = { operations: config.system.operations, contractsPackage: contracts.name, corePackage: core.name,
      transport: config.applications.client.transport,
      apiOptions: config.applications[apiId]?.architecture?.fastify?.options };
  }
  const owners = ownerRecords(config).map((owner) => {
    if (owner.kind === "package") return { ...owner, entries: validatePackage(owner, operations).entries };
    if (owner.kind === "application") {
      const connected = stock && Object.values(config.system.consumers).some(({ owner: id, contract }) => id === owner.id && contract === "inventory");
      return { ...owner, entries: validateClient(owner, operations, connected ? stock : null).entries };
    }
    const provider = stock && stock.operations["stock-reservation"].owner === owner.id;
    const project = validateServer(owner, operations, provider ? stock.operations : null,
      provider ? { contracts: stock.contractsPackage, core: stock.corePackage } : {});
    return { ...owner, entries: project.entries, packageDependencies: provider ? [stock.corePackage] : [] };
  });
  const projection = operations.composeRepositorySeed({ config, owners });
  return { apiVersion: "monoatlas.seed-project/v1", design: createRepositoryDesign(config), config: authorRepositoryConfiguration(config),
    architecture: { profile: "repository-model" }, entries: projection.entries, fingerprint: projection.fingerprint };
}
