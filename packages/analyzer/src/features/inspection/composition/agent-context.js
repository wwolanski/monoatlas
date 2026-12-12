import { discoverWorkspaceProjects } from "#src/features/analysis/infrastructure/adapters/out/typescript/workspace-projects.js";
import { packagePortReference } from "#src/features/architecture/domain/package-ports.js";
import { createReferenceArchitecture } from "#src/features/architecture/domain/reference.js";
import { resolveRepositoryOwner } from "#src/features/architecture/domain/repository-model.js";
import { serverPortBoundaryContexts } from "#src/features/architecture/domain/server-architecture.js";
import { resolveTestingSystem } from "#src/features/architecture/domain/testing-system.js";
import { resolveRepositoryConfig } from "#src/features/configuration/domain/resolve-config.js";
import { queryAgentContext } from "#src/features/inspection/application/query-agent-context.js";
import { inspectResolvedPath } from "#src/features/inspection/composition/inspection.js";
import { observeAgentContextSources } from "#src/features/inspection/infrastructure/adapters/out/agent-context-adapter.js";
import { observeInspectionTarget } from "#src/features/inspection/infrastructure/adapters/out/path-inspection-adapter.js";
import { discoverCachedInventory } from "#src/features/repository/composition/cached-inventory.js";
import { openAnalysisCache } from "#src/features/repository/infrastructure/adapters/out/analysis-cache.js";
import { cachedWorkspaceResolver } from "#src/features/repository/infrastructure/adapters/out/cached-workspace-resolver.js";
import { defaultImportFactsCacheDirectory } from "#src/features/repository/infrastructure/adapters/out/file-facts-cache.js";
import { collectPackagePortFacts, packagePortFiles } from "#src/features/repository/infrastructure/adapters/out/package-port-facts.js";
import { collectServerPortAdapterFacts } from "#src/features/repository/infrastructure/adapters/out/port-adapter-facts.js";
import { observePortAdapterRelations } from "#src/features/repository/infrastructure/adapters/out/port-adapter-observation.js";
import { createResolverContext } from "#src/features/repository/infrastructure/adapters/out/resolver-context.js";

const inside = (parent, child) => child === parent || child.startsWith(`${parent}/`);

function portGraphFor({ repositoryRoot, config, inspection, inventory, sources, resolver }) {
  if (inspection.packageId) {
    const pkg = config.model.packages.find(({ id }) => id === inspection.packageId);
    const reference = packagePortReference(pkg, inspection.scope?.feature);
    if (reference) return collectPackagePortFacts({ root: repositoryRoot, settings: config.tooling, reference,
      files: packagePortFiles(inventory, pkg, config.tooling), resolveTypeSpecifier: resolver });
  }
  if (!inspection.unitId) {
    return { apiVersion: "monoatlas.ports-and-adapters/v1", status: "not-run", boundaries: [], symbols: [], relations: [], bindings: [], adapterPoints: [], unknown: [] };
  }
  if (inspection.profile?.id !== "node-server") {
    return observePortAdapterRelations({ root: repositoryRoot, config,
      scopePath: inspection.unitId ? inspection.boundaryPath : undefined,
      ...(sources ? { sources } : {}) });
  }
  const app = config.model.applications.find(({ id }) => id === inspection.applicationId);
  const unit = app?.units.find(({ id }) => id === inspection.unitId);
  if (!app || !unit || !app.architecture.modules[unit.id]?.portsAndAdapters) {
    return { apiVersion: "monoatlas.ports-and-adapters/v1", status: "not-run", boundaries: [], symbols: [], relations: [], bindings: [], adapterPoints: [], unknown: [] };
  }
  const files = inventory.files.filter((file) => inside(unit.path, file.path) && !file.testOnly).map(({ path }) => path);
  return collectServerPortAdapterFacts({ root: repositoryRoot, settings: config,
    files, boundaryContexts: serverPortBoundaryContexts(app).filter(({ unitId }) => unitId === unit.id),
    resolveTypeSpecifier: resolver });
}

function resolveAgentTestingSystem(config) {
  const declaration = config.testingSystem ?? config.model.testingSystem;
  return declaration ? resolveTestingSystem(config.model, declaration) : null;
}

function testingContext(system, inspection, testPaths = [], testingFiles = null) {
  if (!system) return { status: "not-declared", owner: null, suites: [], gates: [] };
  const ownerId = inspection.packageId ? `package:${inspection.packageId}`
    : inspection.applicationId ? `application:${inspection.applicationId}` : null;
  const owner = system.owners.find((entry) => entry.owner === ownerId) ?? null;
  const linkedTests = testPaths.map((testPath) => testingFiles?.get(testPath))
    .filter((entry) => entry?.owner === ownerId && entry.executable);
  const linkedSuiteIds = new Set(linkedTests.flatMap((entry) => entry.assignedSuites ?? []));
  const ownerSuites = system.suites.filter((suite) => suite.owner === ownerId);
  const suites = linkedSuiteIds.size
    ? ownerSuites.filter(({ id }) => linkedSuiteIds.has(id)).map((suite) => ({ ...suite, provenance: "linked-test" }))
    : ownerSuites.map((suite) => ({ ...suite, provenance: "owner-candidate" }));
  const suiteIds = new Set(suites.map(({ id }) => id));
  const gates = system.gates.filter((gate) => gate.scopeOwners?.includes(ownerId) &&
    (gate.requiredSuites ?? []).some((selection) => suiteIds.has(selection.suite ?? selection.suiteId)));
  return {
    status: owner?.management ?? "owner-not-declared",
    owner: owner ? { owner: owner.owner, sourceRoots: owner.sourceRoots, testRoot: owner.testRoot, management: owner.management, reason: owner.reason } : null,
    suites: suites.map(({ id, runner, variants, files, provenance }) => ({ id, runner, provenance,
      variants: variants?.map(({ id: variantId, required }) => ({ id: variantId, required })) ?? [],
      include: (files?.include ?? []).slice(0, 4), exclude: (files?.exclude ?? []).slice(0, 3) })),
    gates: gates.slice(0, 8).map(({ id, requiredSuites, requiredCapabilities, policy }) => ({
      id,
      requiredSuites: requiredSuites.filter((selection) => suiteIds.has(selection.suite ?? selection.suiteId))
        .map(({ suite, suiteId, variants }) => ({ suite: suite ?? suiteId, variants })),
      requiredCapabilities,
      policy,
    })),
  };
}

function publicEntriesFor(config, inspection) {
  if (inspection.package?.contract?.entries) {
    const packageRoot = inspection.package.root;
    return Object.entries(inspection.package.contract.entries).map(([key, entry]) => ({
      key, source: packageRoot && packageRoot !== "." ? `${packageRoot}/${entry.source}` : entry.source,
      kind: entry.kind, capabilities: entry.capabilities,
      provenance: { kind: "package-contract", field: `packages.${inspection.packageId}.contract.entries.${key}` },
    }));
  }
  const app = config.model.applications.find(({ id }) => id === inspection.applicationId);
  const unit = app?.units.find(({ id }) => id === inspection.unitId);
  if (!app) return [];
  if (inspection.profile?.id === "react-client" && unit) {
    const reference = createReferenceArchitecture({ architecture: app.architecture,
      paths: { source: app.paths.source, features: app.paths.units,
        packages: config.tooling?.paths?.packages ?? null, tests: app.paths.tests }, featureName: unit.id });
    return reference.nodes.filter((entry) => entry.nodeId === "feature.public-entry" && entry.owner === unit.id)
      .map((entry) => ({ key: entry.nodeId, source: entry.path, kind: "feature-public-entry",
        provenance: entry.provenance }));
  }
  if (inspection.profile?.id !== "node-server") return [];
  if (!unit) return [];
  const prefix = unit.path;
  return Object.entries(app.architecture.entries).map(([key, source]) => ({ key, source: `${prefix}/${source}`,
    kind: "module-entry", provenance: { kind: "server-architecture", field: `applications.${app.id}.architecture.entries.${key}` } }));
}

function consumerImpact(importers, config, inspection) {
  const observed = importers.map((entry) => {
    const location = resolveRepositoryOwner(config.model, entry.path);
    return { ...entry, owner: location.owner ?? null, scope: location.scope ?? null,
      ownerStatus: location.status };
  });
  const sameScope = (scope) => scope?.kind === inspection.scope?.kind &&
    scope?.applicationId === inspection.scope?.applicationId && scope?.unitId === inspection.scope?.unitId &&
    scope?.packageId === inspection.scope?.packageId && scope?.feature === inspection.scope?.feature;
  return {
    status: "static-import-observation",
    scope: inspection.scope ?? null,
    observedWithinOwner: observed.filter(({ scope }) => sameScope(scope)),
    observedExternalConsumers: observed.filter(({ scope, ownerStatus }) =>
      (ownerStatus === "declared" || ownerStatus === "repository") && !sameScope(scope)),
    unassignedConsumers: observed.filter(({ ownerStatus }) => !["declared", "repository"].includes(ownerStatus)),
    inventoryScope: "declared-source-files",
  };
}

/** Resolve ownership and observe source relationships for an agent's next change. */
export async function getAgentContext({ root = process.cwd(), target, symbol, requireIndex = false } = {}) {
  if (target === undefined && typeof symbol !== "string") {
    throw new TypeError("Agent context requires a target path or symbol name.");
  }
  if (target !== undefined && typeof target !== "string") throw new TypeError("target must be a repository-relative path.");
  if (symbol !== undefined && (typeof symbol !== "string" || !symbol.trim())) throw new TypeError("symbol must be a non-empty name.");

  // A concurrent edit can invalidate a cold index while it is being built.
  // Retry once from configuration discovery, then report unstable inputs.
  for (let attempt = 0; attempt < 2; attempt++) {
    const initial = observeInspectionTarget({ root, target: target ?? "." });
    if (target !== undefined && !initial.existence.exists) {
      return { apiVersion: "monoatlas.agent-context/v1", status: "not-found", reason: "missing-path",
        query: { target: initial.relativePath, symbol: symbol ?? null }, candidates: [] };
    }
    const repositoryRoot = initial.repositoryRoot;
    const targetPath = target === undefined ? null : initial.relativePath;
    const config = resolveRepositoryConfig(initial.parsed, initial.directory);
    const cacheDirectory = defaultImportFactsCacheDirectory(repositoryRoot);
    const cache = openAnalysisCache({ root: repositoryRoot, config });
    if (requireIndex && !cache) throw new Error("Cannot open the analysis cache for this repository.");
    try {
      const result = projectContext({ initial, config, repositoryRoot, targetPath, symbol, cacheDirectory, cache });
      if (cache && !cache.commit()) continue;
      if (requireIndex && !cache.stats.hits["context-index"] && !cache.stats.writes["context-index"]) {
        throw new Error("Could not publish a complete context index.");
      }
      return result;
    } finally { cache?.close(); }
  }
  throw Object.assign(new Error("Repository inputs changed during context indexing. Retry after editing stops."),
    { code: "stale-inputs" });
}

function projectContext({ initial, config, repositoryRoot, targetPath, symbol, cacheDirectory, cache }) {
  const inventory = discoverCachedInventory({ root: repositoryRoot, config, cacheDirectory }, cache);
  const projectResult = discoverWorkspaceProjects({ root: repositoryRoot, config, inventory });
  const resolver = cachedWorkspaceResolver({ root: repositoryRoot, config, inventory,
    projects: projectResult.projects, resolverContext: createResolverContext() }, cache);
  const testingSystem = resolveAgentTestingSystem(config);
  const testPaths = [...(inventory.testingFiles ?? new Map())]
    .filter(([, facts]) => facts.role === "test" && facts.executable)
    .map(([file]) => file);
  const sourceIndex = observeAgentContextSources({ root: repositoryRoot, target: targetPath, symbol,
    files: inventory.files, resolve: resolver.resolve, tests: testPaths, cache, projects: projectResult });
  resolver.persist?.();
  const declarations = sourceIndex.declarations ?? [];
  const matchingDeclarations = symbol ? declarations.filter((entry) => entry.name === symbol || entry.qualifiedName === symbol) : [];
  if (symbol && matchingDeclarations.length !== 1) return queryAgentContext({ target: targetPath, symbol, declarations });

  const selectedPath = matchingDeclarations[0]?.path ?? targetPath;
  if (!selectedPath) return queryAgentContext({ target: targetPath, symbol, declarations });
  const inspection = inspectResolvedPath(initial, config, selectedPath);
  const selectedTesting = testingContext(testingSystem, inspection,
    sourceIndex.tests.map(({ path: testPath }) => testPath), inventory.testingFiles);
  const portsAndAdapters = portGraphFor({ repositoryRoot, config, inspection, inventory,
    sources: sourceIndex.sources, resolver: resolver.resolve });

  return queryAgentContext({
    inspection,
    target: targetPath,
    symbol,
    declarations: symbol ? matchingDeclarations : declarations,
    importers: sourceIndex.importers,
    relatedModules: sourceIndex.upstreamImporters,
    tests: sourceIndex.tests,
    portsAndAdapters,
    testing: selectedTesting,
    publicEntries: publicEntriesFor(config, inspection),
    impact: consumerImpact(sourceIndex.importers, config, inspection),
    sourceLimitations: sourceIndex.limitations,
  });
}
