import {
  authorOwnerArchitecture, authorRepositoryConfiguration, authoredConfigurationPath,
  configureInventoryReservationExample, createRepositoryDesign, normalizeScaffolding, portableScopes, portableSeedDirectories,
  projectRepositoryArchitecture, readRepositoryDesign, validateServerSeedRuntimePaths,
} from "#src/features/architecture/index.js";
import type {
  ArchitectureContentKind, ExplicitArchitecture, RepositoryApplication,
  RepositoryDesign, RepositoryModelConfig, RepositoryPackage, SeedProject,
  SeedProjectEntry, ServerArchitectureConfig, SystemSeedDesign,
} from "#src/features/architecture/index.js";
import {
  canonicalJson, matchesPathGlob, seedContentFingerprint, seedDataFingerprint,
} from "#src/features/architecture/primitives.js";
import type {
  PackageBlueprintInput, RepositorySeedOperations, RepositorySeedResult,
} from "#src/features/seed/application/ports/out/repository-seed-operations-port.js";

type ApplicationOwner = {
  readonly kind: "application" | "server";
  readonly id: string;
  readonly workspaceId: string;
  readonly root: string;
  readonly profile: string;
  readonly app: RepositoryApplication;
};
type PackageOwner = {
  readonly kind: "package";
  readonly id: string;
  readonly workspaceId: string;
  readonly root: string;
  readonly pkg: RepositoryPackage;
};
type OwnerRecord = ApplicationOwner | PackageOwner;

interface InventoryIntegration {
  readonly operations: NonNullable<RepositoryModelConfig["system"]>["operations"];
  readonly contractsPackage: string;
  readonly corePackage: string;
  readonly warehousePackage?: string;
  readonly transport?: RepositoryApplication["transport"];
  readonly apiOptions?: NonNullable<ServerArchitectureConfig["fastify"]>["options"];
}

interface RepositoryOwnerReference {
  readonly kind: "application" | "server" | "package";
  readonly id: string;
  readonly workspaceId: string;
}

const lexical = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0;
const same = (left: unknown, right: unknown): boolean => canonicalJson(left) === canonicalJson(right);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function assertOperations(operations: RepositorySeedOperations): void {
  const required: readonly (keyof RepositorySeedOperations)[] = [
    "createClientSeedProject", "createServerArchitecture", "createServerSeedProject", "renderPackageBlueprint",
    "renderSystemSeed", "createInventoryServerEntries", "createInventoryReservationTestEntry",
    "createInventoryReservationE2EEntries", "createInventoryClientEntries", "composeRepositorySeed",
  ];
  for (const name of required) {
    if (typeof operations?.[name] !== "function") throw new TypeError(`Repository seed operations require ${name}.`);
  }
}

function workspaceRoot(config: RepositoryModelConfig, workspaceId: string): string {
  const workspace = config.workspaces[workspaceId];
  if (!workspace) throw new TypeError(`Repository seed owner refers to unknown workspace "${workspaceId}".`);
  return workspace.root;
}

function ownerRecords(config: RepositoryModelConfig): OwnerRecord[] {
  const applications: ApplicationOwner[] = Object.entries(config.applications).map(([id, app]) => ({
    kind: app.profile.id === "node-server" ? "server" : "application",
    id,
    workspaceId: app.workspaceId,
    root: workspaceRoot(config, app.workspaceId),
    profile: app.profile.id,
    app,
  }));
  const packages: PackageOwner[] = Object.entries(config.packages).map(([id, pkg]) => ({
    kind: "package", id, workspaceId: pkg.workspaceId, root: workspaceRoot(config, pkg.workspaceId), pkg,
  }));
  return [...applications, ...packages].sort((left, right) => lexical(left.workspaceId, right.workspaceId));
}

function unsupported(field: string, message: string, remedy: string): never {
  throw new TypeError(`Repository seed does not support ${field}: ${message} ${remedy}`);
}

function projectEntries(values: readonly unknown[]): SeedProjectEntry[] {
  return values.map((value) => {
    if (!isRecord(value) || typeof value.path !== "string" ||
        (value.kind !== "file" && value.kind !== "directory")) {
      throw new TypeError("Repository seed renderers must return file or directory entries with paths.");
    }
    if (value.kind === "file" && typeof value.content !== "string") {
      throw new TypeError(`Repository seed file "${value.path}" must include string content.`);
    }
    const rawReason = value.reason;
    if (!isRecord(rawReason) || typeof rawReason.code !== "string" || typeof rawReason.message !== "string") {
      throw new TypeError(`Repository seed entry "${value.path}" must include a reason.`);
    }
    const contentKinds: readonly ArchitectureContentKind[] = ["structural", "base", "starter", "example"];
    if (value.contentKind !== undefined &&
        (typeof value.contentKind !== "string" || !contentKinds.includes(value.contentKind as ArchitectureContentKind))) {
      throw new TypeError(`Repository seed entry "${value.path}" has an unsupported content kind.`);
    }
    // Renderer adapters are trusted collaborators; validation narrows their payload before it enters the project contract.
    const metadata = value as Partial<SeedProjectEntry>;
    return {
      ...metadata,
      path: value.path,
      kind: value.kind,
      reason: { code: rawReason.code, message: rawReason.message },
      technical: typeof value.technical === "boolean" ? value.technical : false,
    };
  });
}

function validateClient(owner: ApplicationOwner, operations: RepositorySeedOperations,
  inventoryIntegration: InventoryIntegration | null = null): SeedProject {
  const { id, app, root } = owner;
  if (app.profile.id !== "react-client" || !app.architecture || app.architecture.profile !== "feature-layered") {
    unsupported(`applications.${id}.architecture`, "the React renderer requires a feature-layered client architecture.",
      "Select the react-client profile and persist its complete feature architecture.");
  }
  const architecture: ExplicitArchitecture = app.architecture;
  const scaffolding = app.scaffolding === null ? null : normalizeScaffolding(
    app.scaffolding,
  );
  if (scaffolding && scaffolding.runtime !== "react-vite") {
    unsupported(`applications.${id}.scaffolding.runtime`, "the React renderer supports only the react-vite runtime.",
      "Select react-vite or add a renderer for the declared runtime.");
  }
  if (app.testing !== null && "runner" in app.testing && app.testing.runner === "node-test") {
    unsupported(`applications.${id}.testing.runner`, "the React renderer supports Vitest testing.",
      "Select the client testing profile or add a renderer for the declared runner.");
  }
  const features = Object.keys(architecture.features || {}).sort(lexical);
  if (!same(features, [...app.units].sort(lexical))) {
    unsupported(`applications.${id}.architecture.features`, "feature owners must exactly match the declared units.",
      "Edit the full feature architecture so it declares every listed unit and no unnamed feature.");
  }
  const project = operations.createClientSeedProject({
    id, root, units: app.units, architecture,
    testing: app.testing,
    scaffolding,
    connectedInventory: Boolean(inventoryIntegration),
  });
  let entries: readonly SeedProjectEntry[] = project.entries;
  if (inventoryIntegration) {
    const transport = app.transport;
    const apiId = inventoryIntegration.operations["stock-reservation"].owner;
    if (!transport || transport.api !== apiId || !["proxy", "cors"].includes(transport.mode)) {
      unsupported(`applications.${id}.architecture.decisions.transport`, "the Inventory example requires an explicit proxy or CORS transport to its declared API.",
        `Set the client transport to { api: ${JSON.stringify(apiId)}, mode: "proxy" } or configure CORS on that API and select mode "cors".`);
    }
    const corsOrigin = inventoryIntegration.apiOptions?.cors?.origin;
    if (transport.mode === "cors" && !corsOrigin) {
      unsupported(`applications.${id}.architecture.decisions.transport.mode`, "direct Inventory transport requires an explicitly enabled CORS origin on its API.",
        "Enable the API CORS option with a literal origin or a named environment key.");
    }
    entries = projectEntries(operations.createInventoryClientEntries({
      root, entries, operations: inventoryIntegration.operations,
      contractsPackage: inventoryIntegration.contractsPackage, transport,
    }));
    const manifestEntry = entries.find(({ path }) => path === "package.json");
    const browserEntries = projectEntries(operations.createInventoryReservationE2EEntries({
      root,
      manifestEntry,
      clientWorkspaceName: `@monoatlas/${id}`,
      apiWorkspaceName: `@monoatlas/${apiId}`,
      transport,
      corsOrigin,
    }));
    const replaced = new Set(["playwright.config.js", ...browserEntries.map(({ path }) => path)]);
    entries = [...entries.filter((entry) => !replaced.has(entry.path)), ...browserEntries];
    const server = transport.mode === "proxy" ? `  server: {
    port: Number(process.env.CLIENT_PORT ?? 5173),
    proxy: { "/api": { target: process.env.API_PROXY_TARGET ?? \`http://127.0.0.1:\${process.env.PORT ?? "3000"}\`, changeOrigin: true } },
  },` : `  server: { port: Number(process.env.CLIENT_PORT ?? 5173) },`;
    entries = entries.map((entry) => {
      if (entry.path !== "vite.config.js") return entry;
      if (typeof entry.content !== "string") throw new TypeError("Generated Vite configuration must include source content.");
      return { ...entry, content: entry.content.replace(
        "  esbuild: { jsx: \"automatic\" },",
        `${server}\n  esbuild: { jsx: "automatic" },`,
      ).replace("import { URL, fileURLToPath } from \"node:url\";", "import process from \"node:process\";\nimport { URL, fileURLToPath } from \"node:url\";") };
    });
  } else if (app.transport) {
    unsupported(`applications.${id}.architecture.decisions.transport`, "this React seed renderer does not connect to a declared API outside the Inventory system template.",
      "Use the full-system seed renderer or add an explicit transport generator.");
  }
  if (!same(project.design.architecture, authorOwnerArchitecture("react-client", architecture))) {
    unsupported(`applications.${id}.architecture`, "the React renderer would normalize or discard part of the explicit architecture.",
      "Use the architecture generated by materializeArchitecture and keep each declared decision explicit.");
  }
  return { ...project, entries };
}

function validateServer(owner: ApplicationOwner, operations: RepositorySeedOperations,
  systemOperations: NonNullable<RepositoryModelConfig["system"]>["operations"] | null = null,
  packageNames: Partial<{ readonly contracts: string; readonly core: string; readonly warehouse?: string }> = {}): { readonly entries: readonly SeedProjectEntry[] } {
  const { id, app, root } = owner;
  if (app.profile.id !== "node-server" || !app.architecture || app.architecture.profile !== "module-layered") {
    unsupported(`applications.${id}.architecture`, "the server renderer requires a node-server architecture.",
      "Select the node-server profile and persist its complete architecture.");
  }
  const serverConfiguration: ServerArchitectureConfig = app.architecture;
  const { fastify, schedule, workers } = serverConfiguration;
  const authoredHttp = systemOperations && fastify
    ? { ...fastify, routes: fastify.routes.filter(({ kind }) => kind !== "business") }
    : fastify;
  const serverArchitecture = { ...serverConfiguration, ...(authoredHttp ? { fastify: authoredHttp } : {}) };
  const project = operations.createServerSeedProject({
    apiVersion: "monoatlas.server-seed-design/v2",
    applicationId: id,
    root,
    starters: true,
    example: systemOperations ? false : fastify?.routes.some((route) => route.kind === "business") ?? false,
    exposeHeadRoutes: fastify?.routes.some(({ method }) => method === "HEAD") ?? true,
    architecture: authorOwnerArchitecture("node-server", serverArchitecture),
  }, { fastify: authoredHttp, schedule, workers, logging: serverConfiguration.logging });
  const field = firstDifference(serverArchitecture, project.architecture, ["applications", id, "architecture"]);
  if (field) unsupported(authoredConfigurationPath(field).join("."), "this declaration differs from the generated Node server.",
    "Use the conventional server layout and its declared Fastify entries and routes.");
  if (app.scaffolding !== null) {
    unsupported(`applications.${id}.scaffolding`, "server scaffolding options are not represented by the server renderer.",
      "Set scaffolding to null or use the system preset.");
  }
  const generatedTests = project.entries.filter(({ kind, path }) => kind === "file" && path.startsWith(`${root}/tests/`) &&
    path.endsWith(".integration.test.ts")).map(({ path }) => path.slice(root.length + 1));
  if (systemOperations) generatedTests.push("tests/integration/stock-reservation.integration.test.ts");
  const files = app.testing && "files" in app.testing ? app.testing.files : [];
  if (app.testing !== null && (!files.length || !generatedTests.every((path) => files.some((pattern) => matchesPathGlob(path, pattern))))) {
    unsupported(`applications.${id}.testing.files`, `the generated integration tests are ${generatedTests.join(" and ")}.`,
      "Select this file or the generated tests/**/*.integration.test.ts pattern.");
  }
  if (!systemOperations) return project;
  const inventoryEntries = projectEntries(operations.createInventoryServerEntries({
    root,
    architecture: serverConfiguration,
    operations: systemOperations,
    ...(packageNames.contracts ? { contractsPackage: packageNames.contracts } : {}),
    ...(packageNames.core ? { corePackage: packageNames.core } : {}),
    ...(packageNames.warehouse ? { warehousePackage: packageNames.warehouse } : {}),
  }));
  const testEntry = projectEntries([operations.createInventoryReservationTestEntry({
    root, publicEntry: `${serverConfiguration.directories.units}/inventory/${serverConfiguration.entries.public}`,
  })]);
  const generatedEntries = [...inventoryEntries, ...testEntry];
  const replaced = new Set(generatedEntries.map(({ path }) => path));
  return { ...project, entries: [...project.entries.filter(({ path }) => !replaced.has(path)), ...generatedEntries] };
}

function validatePackage(owner: PackageOwner, operations: RepositorySeedOperations, inventoryWarehouse: boolean): { readonly entries: readonly SeedProjectEntry[] } {
  const { id, pkg, root } = owner;
  const contract = pkg.contract;
  if (!contract) unsupported(`packages.${id}.architecture.decisions.contract`, "a package without an explicit contract has no safe generator selection.",
    "Choose a package blueprint and persist its contract before seeding.");
  if (!same(pkg.policy.sourceEntrypoints, ["src/index.ts"])) {
    unsupported(authoredConfigurationPath(["packages", id, "policy", "sourceEntrypoints"]).join("."),
      "the declared source layout conflicts with the package renderer's emitted files.",
      "Use src/index.ts or add a renderer for the declared source layout.");
  }
  const input: PackageBlueprintInput = {
    name: pkg.name,
    blueprint: contract.kind,
    distribution: contract.distribution,
    examples: pkg.scaffolding?.examples ?? false,
    ...(inventoryWarehouse ? { inventoryWarehouse } : {}),
    policy: pkg.policy,
  };
  const generated = operations.renderPackageBlueprint(input);
  if (!same(generated.contract, contract)) {
    unsupported(`packages.${id}.architecture.decisions.contract`, "the declared entries do not exactly match a supported single-entry package blueprint.",
      "Use a contract returned by renderPackageBlueprint or add a renderer for the declared entries.");
  }
  if (!same(generated.capabilities, pkg.capabilities)) {
    unsupported(`packages.${id}.capabilities`, "capabilities differ from the selected package blueprint.",
      "Use the capabilities returned by renderPackageBlueprint for the declared kind.");
  }
  const fields = ["layout", "layers", "sourceEntrypoints", "portsAndAdapters", "portsAndAdaptersLayout", "features",
    "sourceLint", "facade", "publicProducts", "portable"] as const;
  for (const field of fields) {
    if (!Object.hasOwn(pkg.policy, field)) continue;
    if (!same(generated.policy[field], pkg.policy[field])) {
      unsupported(authoredConfigurationPath(["packages", id, "policy", field]).join("."), "the declared source layout conflicts with the package renderer's emitted files.",
        `Use the rendered ${field} declaration or add a renderer for the declared source layout.`);
    }
  }
  const directories = portableSeedDirectories(portableScopes({ pkg: { ...pkg, root, id } }));
  return {
    entries: [...directories.map((path): SeedProjectEntry => ({
      kind: "directory", path, contentKind: "structural", technical: false,
      reason: { code: "package-blueprint", message: "Required by the package's selected portable module." },
    })), ...generated.files.map((entry): SeedProjectEntry => ({
      kind: "file",
      path: `${root}/${entry.path}`,
      content: entry.contents,
      contentKind: entry.contentKind,
      technical: false,
      reason: { code: "package-blueprint", message: `Generated package entry from the explicit ${contract.kind} contract.` },
    }))],
  };
}

function systemOwners(config: RepositoryModelConfig): (entry: SeedProjectEntry) => RepositoryOwnerReference[] {
  const ownerByWorkspace = new Map(ownerRecords(config).map((owner): [string, RepositoryOwnerReference] => [owner.workspaceId, {
    kind: owner.kind === "server" ? "application" : owner.kind,
    id: owner.id,
    workspaceId: owner.workspaceId,
  }]));
  return (entry) => {
    const owner = Object.entries(config.workspaces).sort((left, right) => right[1].root.length - left[1].root.length)
      .find(([, workspace]) => entry.path === workspace.root || entry.path.startsWith(`${workspace.root}/`));
    if (owner) {
      const reference = ownerByWorkspace.get(owner[0]);
      return reference ? [reference] : [...ownerByWorkspace.values()];
    }
    return [...ownerByWorkspace.values()];
  };
}

function firstDifference(actual: unknown, expected: unknown, path: string[] = []): string[] | null {
  if (same(actual, expected)) return null;
  if (Array.isArray(actual) && Array.isArray(expected)) {
    const length = Math.max(actual.length, expected.length);
    for (let index = 0; index < length; index += 1) {
      const field = firstDifference(actual[index], expected[index], [...path, String(index)]);
      if (field) return field;
    }
  } else if (isRecord(actual) && isRecord(expected)) {
    for (const key of new Set([...Object.keys(expected), ...Object.keys(actual)])) {
      const field = firstDifference(actual[key], expected[key], [...path, key]);
      if (field) return field;
    }
  }
  return path;
}

function validateInventorySystemConfig(config: RepositoryModelConfig): void {
  const system = config.system;
  if (!system) throw new TypeError("Inventory system validation requires a system declaration.");
  const client = config.applications.client;
  if (!client || !client.architecture || client.architecture.profile !== "feature-layered" ||
      !client.architecture.features.inventory?.extensions["backend-integration"]) {
    unsupported("applications.client.architecture.features.inventory.extensions.backend-integration",
      "the client declares inventory as an API contract.", "Enable backend integration for the inventory feature.");
  }
  const selection = client.scaffolding?.selection;
  if (!isRecord(selection) || !Array.isArray(selection.examples) ||
      !selection.examples.some((item: unknown) => isRecord(item) && item.id === "inventory-reservation" && item.owner === "inventory")) {
    unsupported("applications.client.scaffolding.selection.examples", "the inventory contract requires the stock reservation example.",
      "Select Inventory reservation for the inventory feature.");
  }
  const withoutSystem = { ...config };
  delete withoutSystem.system;
  const expected = configureInventoryReservationExample(withoutSystem);
  const field = firstDifference(system, expected.system, ["system"]);
  if (field) unsupported(field.join("."), "the inventory example cannot implement this declaration.",
    "Use the supplied stock contract or implement a renderer for the additional behavior.");
  const apiRoutes = config.applications.api?.architecture;
  const expectedRoutes = expected.applications.api?.architecture;
  const actualFastify = apiRoutes?.profile === "module-layered" ? apiRoutes.fastify?.routes : undefined;
  const expectedFastify = expectedRoutes?.profile === "module-layered" ? expectedRoutes.fastify?.routes : undefined;
  const routeField = firstDifference(actualFastify, expectedFastify, ["applications", "api", "architecture", "extensions", "http", "routes"]);
  if (routeField) unsupported(routeField.join("."), "the route declarations differ from the stock API implementation.",
    "Align their schemas, methods and paths with the inventory operations.");
}

function renderSystemProject(config: RepositoryModelConfig, operations: RepositorySeedOperations): RepositorySeedResult {
  const api = config.applications.api;
  const client = config.applications.client;
  if (!api || !client || api.profile.id !== "node-server" || client.profile.id !== "react-client" ||
      !api.architecture || api.architecture.profile !== "module-layered" ||
      !client.architecture || client.architecture.profile !== "feature-layered") {
    unsupported("applications", "the full-system renderer requires a node-server API and feature-layered React client.",
      "Declare both supported application profiles with complete architectures.");
  }
  const apiArchitecture: ServerArchitectureConfig = api.architecture;
  const clientArchitecture: ExplicitArchitecture = client.architecture;
  validateServerSeedRuntimePaths(apiArchitecture);
  const systemDesign: SystemSeedDesign = {
    apiVersion: "monoatlas.system-seed-design/v3",
    applications: {
      api: { architecture: authorOwnerArchitecture("node-server", apiArchitecture) },
      client: { architecture: authorOwnerArchitecture("react-client", clientArchitecture, client.transport) },
    },
    exposeHeadRoutes: apiArchitecture.fastify?.routes.some(({ method }) => method === "HEAD") ?? true,
  };
  const rendered = operations.renderSystemSeed(systemDesign);
  const expected = projectRepositoryArchitecture(rendered.config);
  // Analysis settings do not select runtime templates.
  const expectedModel = { ...expected };
  if (config.externalPackages !== undefined) expectedModel.externalPackages = config.externalPackages;
  else delete expectedModel.externalPackages;
  const tooling = { ...expectedModel.tooling, rules: config.tooling.rules };
  const applications: Record<string, RepositoryApplication> = { ...expectedModel.applications };
  for (const [id, app] of Object.entries(applications)) {
    const authored = config.applications[id];
    if (authored) applications[id] = { ...app, rules: authored.rules };
  }
  if (same([...api.units].sort(), [...applications.api.units].sort())) {
    applications.api = { ...applications.api, units: api.units };
  }
  const packages: Record<string, RepositoryPackage> = { ...expectedModel.packages };
  for (const [id, pkg] of Object.entries(packages)) {
    const authored = config.packages[id];
    if (!authored) continue;
    packages[id] = { ...pkg, policy: {
      ...pkg.policy,
      enabled: authored.policy.enabled,
      allowedDependencies: authored.policy.allowedDependencies,
      enforcePublicImports: authored.policy.enforcePublicImports,
      typeLocality: authored.policy.typeLocality,
    } };
  }
  const field = firstDifference(config, { ...expectedModel, tooling, applications, packages });
  if (field) unsupported(authoredConfigurationPath(field).join("."), "the Notes system template cannot emit this declaration.",
    "Review this field in the architecture contract.");
  const ownersFor = systemOwners(config);
  const entries = projectEntries(rendered.entries).map((entry) => {
    const repositoryOwners = ownersFor(entry);
    const content = entry.path === ".monoatlas/config.yaml"
      ? `${canonicalJson(authorRepositoryConfiguration(config), 2)}\n`
      : entry.content;
    if (entry.kind === "file" && content === undefined) {
      throw new TypeError(`Generated system file "${entry.path}" has no content.`);
    }
    return {
      ...entry,
      ...(content === undefined ? {} : { content }),
      repositoryOwners,
      ...(entry.kind === "file" && content !== undefined ? { contentFingerprint: seedContentFingerprint(content) } : {}),
    };
  });
  return {
    apiVersion: "monoatlas.seed-project/v1",
    design: createRepositoryDesign(config),
    config: authorRepositoryConfiguration(config),
    architecture: { profile: "full-system", version: 1 },
    entries,
    fingerprint: seedDataFingerprint(entries),
  };
}

/** Render an authored repository design using the same owner renderers as the individual seed APIs. */
export function createRepositorySeedProject(input: RepositoryDesign, operations: RepositorySeedOperations): RepositorySeedResult {
  assertOperations(operations);
  const config = readRepositoryDesign(input);
  const system = config.system;
  const hasInventoryExample = Boolean(system?.contracts.inventory || system?.operations["stock-reservation"]);
  if (system !== undefined && !hasInventoryExample) return renderSystemProject(config, operations);
  if (hasInventoryExample) validateInventorySystemConfig(config);
  const technical = Object.entries(config.technical ?? {});
  if (technical.length) {
    const [id, owner] = technical[0];
    unsupported(`technical.${id}`, `the technical workspace ${workspaceRoot(config, owner.workspaceId)} has no seed renderer.`,
      "Inspect its declared contract separately or author a seed design containing only supported owners.");
  }
  const unmanaged = Object.entries(config.unmanaged);
  if (unmanaged.length) {
    const [id, owner] = unmanaged[0];
    unsupported(`unmanaged.${id}`, `there is no generator for the declared workspace ${workspaceRoot(config, owner.workspaceId)}.`,
      "Remove the unmanaged declaration or assign that workspace to a supported application or explicit package contract.");
  }
  let stock: InventoryIntegration | null = null;
  if (hasInventoryExample && system) {
    const contractsId = system.contracts.inventory.owner;
    const contracts = config.packages[contractsId];
    const core = config.packages.core;
    if (!contracts?.scaffolding?.examples || core?.contract?.kind !== "pure" || !core.scaffolding?.examples) {
      unsupported("packages", "stock reservations use example exports from the contracts and core packages.",
        "Enable examples on the inventory contract package and the pure core package.");
    }
    const systemOperations = system.operations;
    const apiId = systemOperations["stock-reservation"].owner;
    const api = config.applications[apiId];
    const apiOptions = api?.architecture?.profile === "module-layered" ? api.architecture.fastify?.options : undefined;
    // A standalone inventory example keeps its local adapter. Connect the optional
    // warehouse only when the design declares the example and both feature APIs.
    const warehouse = config.packages.warehouse;
    const ledger = warehouse?.scaffolding?.examples && warehouse.contract?.kind === "node" &&
      warehouse.contract.distribution === "publishable" && warehouse.policy.layout === "feature-layered" &&
      warehouse.policy.features?.stock && warehouse.policy.features.movements;
    stock = {
      ...(ledger ? { warehousePackage: warehouse.name } : {}),
      operations: systemOperations,
      contractsPackage: contracts.name,
      corePackage: core.name,
      transport: config.applications.client?.transport,
      apiOptions,
    };
  }
  const owners = ownerRecords(config).map((owner) => {
    if (owner.kind === "package") return { ...owner, entries: validatePackage(owner, operations, owner.id === "warehouse" && Boolean(stock?.warehousePackage)).entries };
    if (owner.kind === "application") {
      const connected = stock && Object.values(config.system?.consumers ?? {}).some(({ owner: id, contract }) =>
        id === owner.id && contract === "inventory");
      const project = validateClient(owner, operations, connected ? stock : null);
      return { ...owner, entries: project.entries };
    }
    const provider = stock?.operations["stock-reservation"].owner === owner.id ? stock : null;
    const project = validateServer(owner, operations, provider ? provider.operations : null,
      provider ? { contracts: provider.contractsPackage, core: provider.corePackage, warehouse: provider.warehousePackage } : {});
    return { ...owner, entries: project.entries, packageDependencies: provider ? [provider.corePackage, ...(provider.warehousePackage ? [provider.warehousePackage] : [])] : [] };
  });
  const projection = operations.composeRepositorySeed({ config, owners });
  return {
    apiVersion: "monoatlas.seed-project/v1",
    design: createRepositoryDesign(config),
    config: authorRepositoryConfiguration(config),
    architecture: { profile: "repository-model" },
    entries: projection.entries,
    fingerprint: projection.fingerprint,
  };
}
