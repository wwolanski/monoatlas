import { discoverWorkspaceProjects, warmWorkspaceIndex } from "#src/features/analysis/projects.js";
import type { RepositoryModelInspection, RepositoryScope, ServerArchitectureConfig, TestingOwnerReference } from "#src/features/architecture/index.js";
import {
  createReferenceArchitecture, packageFeatureEntries, packagePortReference, resolveRepositoryOwner, resolveTestingSystem,
  serverPortBoundaryContexts,
} from "#src/features/architecture/index.js";
import { isIgnoredPath, resolveRepositoryConfig } from "#src/features/configuration/index.js";
import type { ContextImporter } from "#src/features/inspection/application/ports/out/types/inspection-port.js";
import { queryAgentContext } from "#src/features/inspection/application/query-agent-context.js";
import { inspectResolvedPath } from "#src/features/inspection/composition/inspection.js";
import { observeConfiguredInspectionTarget } from "#src/features/inspection/composition/observe-configured-inspection-target.js";
import { observeAgentContextSources } from "#src/features/inspection/infrastructure/adapters/out/agent-context-adapter.js";
import { openAnalysisCache } from "#src/features/repository/cache.js";
import { discoverCachedInventory } from "#src/features/repository/inventory.js";
import { createResolverContext, defaultImportFactsCacheDirectory } from "#src/features/repository/resolver.js";
import type { PathSelectionDecision, RepositorySelection } from "#src/features/repository/selection.js";
import {
  collectPackagePortFacts, collectServerPortAdapterFacts, observePortAdapterRelations, packagePortFiles, observeSemanticPortTypes, type SemanticPortTypes, type SemanticPortObservation,
} from "#src/features/repository/typescript.js";
import { cachedWorkspaceResolver } from "#src/features/repository/workspace.js";

type Inventory = ReturnType<typeof discoverCachedInventory>;
type Config = ReturnType<typeof resolveRepositoryConfig>
  & Parameters<typeof discoverCachedInventory>[0]["config"]
  & NonNullable<Parameters<typeof discoverWorkspaceProjects>[0]["config"]>
  & NonNullable<Parameters<typeof cachedWorkspaceResolver>[0]["config"]>;
type Resolver = ReturnType<typeof cachedWorkspaceResolver>["resolve"];
interface AgentRequest {
  root?: string;
  target?: string;
  symbol?: string;
  requireIndex?: boolean;
  warmAnalysis?: { signal: AbortSignal; onContextReady: (status: string) => void; onComplete: (published: boolean) => void };
}

const inside = (parent: string, child: string) => child === parent || child.startsWith(`${parent}/`);

function portGraphFor({ repositoryRoot, config, inspection, inventory, resolver, semanticPortTypes }: {
  repositoryRoot: string; config: Config; inspection: RepositoryModelInspection; inventory: Inventory;
  resolver: Resolver; semanticPortTypes: () => SemanticPortTypes;
}) {
  if (inspection.packageId) {
    const pkg = config.model.packages.find(({ id }) => id === inspection.packageId);
    const reference = pkg && packagePortReference(pkg, inspection.scope.kind === "package" ? inspection.scope.feature : undefined);
    if (reference) return collectPackagePortFacts({ root: repositoryRoot, settings: config.tooling, semanticPortTypes: semanticPortTypes(), reference,
      files: packagePortFiles(inventory, pkg, config.tooling), resolveTypeSpecifier: resolver });
  }
  if (!inspection.unitId) {
    return { apiVersion: "monoatlas.ports-and-adapters/v1", status: "not-run", boundaries: [], symbols: [], relations: [], bindings: [], adapterPoints: [], unknown: [] };
  }
  if (inspection.profile?.id !== "node-server") {
    const scopePath = inspection.boundaryPath;
    const files = inventory.files.filter((file) => !file.testOnly &&
      (scopePath === "." || file.path === scopePath || file.path.startsWith(`${scopePath}/`))).map(({ path }) => path);
    return observePortAdapterRelations({ root: repositoryRoot, config: { ...config, ignores: config.tooling.ignores },
      files, scopePath, semanticPortTypes: semanticPortTypes(), resolveTypeSpecifier: resolver });
  }
  const app = config.model.applications.find(({ id }) => id === inspection.applicationId);
  const unit = app?.units.find(({ id }) => id === inspection.unitId);
  if (!app || !unit || !app.architecture || !("modules" in app.architecture) || !app.architecture.modules[unit.id]?.portsAndAdapters) {
    return { apiVersion: "monoatlas.ports-and-adapters/v1", status: "not-run", boundaries: [], symbols: [], relations: [], bindings: [], adapterPoints: [], unknown: [] };
  }
  const files = inventory.files.filter((file) => inside(unit.path, file.path) && !file.testOnly).map(({ path }) => path);
  return collectServerPortAdapterFacts({ root: repositoryRoot, settings: config, semanticPortTypes: semanticPortTypes(),
    files, boundaryContexts: serverPortBoundaryContexts({ ...app, architecture: app.architecture }).filter(({ unitId }) => unitId === unit.id),
    resolveTypeSpecifier: resolver });
}

function resolveAgentTestingSystem(config: Config) {
  const declaration = config.testingSystem ?? config.model.testingSystem;
  return declaration ? resolveTestingSystem(config.model, declaration) : null;
}

function testingContext(system: ReturnType<typeof resolveAgentTestingSystem>, inspection: RepositoryModelInspection,
  selectedPath: string, testPaths: readonly string[], testingFiles: Inventory["testingFiles"]) {
  if (!system) return { status: "not-declared", owner: null, suites: [], gates: [] };
  const selectedFile = testingFiles?.get(selectedPath);
  const architectureOwner: TestingOwnerReference | null = inspection.packageId ? `package:${inspection.packageId}`
    : inspection.applicationId ? `application:${inspection.applicationId}` : null;
  const resolvedOwner = selectedFile ? selectedFile.owner ?? null : architectureOwner;
  const owner = system.owners.find((entry) => entry.owner === resolvedOwner) ?? null;
  const ownerId = owner?.owner ?? null;
  const linkedTests = [selectedPath, ...testPaths].map((testPath) => testingFiles?.get(testPath))
    .filter((entry): entry is NonNullable<typeof entry> => entry !== undefined && entry.owner === ownerId && entry.executable === true);
  const linkedSuiteIds = new Set(linkedTests.flatMap((entry) => entry.assignedSuites ?? []));
  const ownerSuites = system.suites.filter((suite) => suite.owner === ownerId);
  const suites = linkedSuiteIds.size
    ? ownerSuites.filter(({ id }) => linkedSuiteIds.has(id)).map((suite) => ({ ...suite, provenance: "linked-test" }))
    : ownerSuites.map((suite) => ({ ...suite, provenance: "owner-candidate" }));
  const suiteIds = new Set(suites.map(({ id }) => id));
  const gates = system.gates.filter((gate) => ownerId !== null && gate.scopeOwners?.includes(ownerId) &&
    (gate.requiredSuites ?? []).some((selection) => suiteIds.has(selection.suite)));
  return {
    status: owner?.management ?? "owner-not-declared",
    owner: owner ? { owner: owner.owner, sourceRoots: owner.sourceRoots, testRoot: owner.testRoot, management: owner.management, reason: owner.reason } : null,
    suites: suites.map(({ id, runner, variants, files, provenance }) => ({ id, runner, provenance,
      variants: variants?.map(({ id: variantId, required }) => ({ id: variantId, required })) ?? [],
      include: (files?.include ?? []).slice(0, 4), exclude: (files?.exclude ?? []).slice(0, 3) })),
    gates: gates.slice(0, 8).map(({ id, requiredSuites, requiredCapabilities, policy }) => ({
      id,
      requiredSuites: requiredSuites.filter((selection) => suiteIds.has(selection.suite))
        .map(({ suite, variants }) => ({ suite, variants })),
      requiredCapabilities,
      policy,
    })),
  };
}

function publicEntriesFor(config: Config, inspection: RepositoryModelInspection) {
  if (inspection.scope.kind === "package") {
    const pkg = config.model.packages.find(({ id }) => id === inspection.packageId);
    if (!pkg) return [];
    const sourcePath = (file: string) => pkg.root === "." ? file : `${pkg.root}/${file}`;
    const entries = Object.entries(inspection.package?.contract?.entries ?? {}).map(([key, entry]) => ({
      key, source: sourcePath(entry.source), kind: entry.kind, capabilities: entry.capabilities,
      provenance: { kind: "package-contract", field: `packages.${pkg.id}.contract.entries.${key}` },
    }));
    const { feature } = inspection.scope;
    if (!feature || !pkg.policy.enabled) return entries;
    const field = `packages.${pkg.id}.policy.features.${feature}`;
    const featureEntries = packageFeatureEntries(pkg.policy, feature).map((file, index) => ({
      key: file, source: sourcePath(file), kind: "feature-public-entry",
      provenance: { kind: "package-feature", field: index === 0 ? field : `${field}.publicEntries.${index - 1}` },
    }));
    return [...entries, ...featureEntries];
  }
  const app = config.model.applications.find(({ id }) => id === inspection.applicationId);
  const unit = app?.units.find(({ id }) => id === inspection.unitId);
  if (!app) return [];
  if (inspection.profile?.id === "react-client" && unit) {
    const reference = createReferenceArchitecture({ architecture: app.architecture as NonNullable<Parameters<typeof createReferenceArchitecture>[0]>["architecture"],
      paths: { source: app.paths.source, features: app.paths.units,
        packages: config.tooling?.paths?.packages ?? null, tests: app.paths.tests }, featureName: unit.id });
    return reference.nodes.filter((entry) => entry.nodeId === "feature.public-entry" && entry.owner === unit.id)
      .map((entry) => ({ key: entry.nodeId, source: entry.path, kind: "feature-public-entry",
        provenance: entry.provenance }));
  }
  if (inspection.profile?.id !== "node-server") return [];
  if (!unit) return [];
  const prefix = unit.path;
  return Object.entries((app.architecture as ServerArchitectureConfig).entries).map(([key, source]) => ({ key, source: `${prefix}/${source}`,
    kind: "module-entry", provenance: { kind: "server-architecture", field: `applications.${app.id}.architecture.entries.${key}` } }));
}

function consumerImpact(importers: readonly ContextImporter[], config: Config, inspection: RepositoryModelInspection) {
  const observed = importers.map((entry) => {
    const location = resolveRepositoryOwner(config.model, entry.path);
    return { ...entry, owner: location.owner ?? null, scope: location.scope ?? null,
      ownerStatus: location.status };
  });
  const sameScope = (scope: RepositoryScope | null) => {
    const target = inspection.scope;
    if (scope?.kind !== target.kind) return false;
    if (scope.kind === "application" && target.kind === "application") return scope.applicationId === target.applicationId;
    if (scope.kind === "business-unit" && target.kind === "business-unit") {
      return scope.applicationId === target.applicationId && scope.unitId === target.unitId;
    }
    if (scope.kind === "package" && target.kind === "package") {
      return scope.packageId === target.packageId && scope.feature === target.feature;
    }
    return true;
  };
  return {
    status: "static-import-observation",
    scope: inspection.scope ?? null,
    observedWithinOwner: observed.filter(({ scope }): boolean => sameScope(scope)),
    observedExternalConsumers: observed.filter(({ scope, ownerStatus }) =>
      (ownerStatus === "declared" || ownerStatus === "repository") && !sameScope(scope)),
    unassignedConsumers: observed.filter(({ ownerStatus }) => !["declared", "repository"].includes(ownerStatus)),
    inventoryScope: "declared-source-files",
  };
}

interface MissingPath {
  apiVersion: "monoatlas.agent-context/v1";
  status: "not-found";
  reason: "missing-path";
  query: { target: string; symbol: string | null };
  candidates: [];
  fileSelection: PathSelectionDecision;
  limitations: string[];
}

/** Resolve ownership and observe source relationships for an agent's next change. */
export async function getAgentContext({ root = process.cwd(), target, symbol, requireIndex = false, warmAnalysis }: AgentRequest = {}): Promise<ReturnType<typeof queryAgentContext> | MissingPath> {
  if (target === undefined && typeof symbol !== "string") {
    throw new TypeError("Agent context requires a target path or symbol name.");
  }
  if (target !== undefined && typeof target !== "string") throw new TypeError("target must be a repository-relative path.");
  if (symbol !== undefined && (typeof symbol !== "string" || !symbol.trim())) throw new TypeError("symbol must be a non-empty name.");

  // A concurrent edit can invalidate a cold index while it is being built.
  // Retry once from configuration discovery, then report unstable inputs.
  for (let attempt = 0; attempt < 2; attempt++) {
    const initial = observeConfiguredInspectionTarget({ root, target: target ?? ".", fullSelection: true });
    const repositoryRoot = initial.repositoryRoot;
    const targetPath = target === undefined ? null : initial.relativePath;
    const config = resolveRepositoryConfig(initial.parsed, initial.directory) as Config;
    const selection = initial.selection;
    const selectionOptions = { ignores: config.tooling.ignores ?? [] };
    const fileSelection = selection.classify(initial.relativePath, { directory: initial.existence.kind === "directory", ...selectionOptions });
    const selectionLimitations = [...selection.limitations, ...(initial.selectionLimitations ?? [])];
    if (symbol) selectionLimitations.push("Symbol lookup is limited to automatically selected source files; declarations in excluded paths may not appear.");
    if (targetPath && !fileSelection.visible) selectionLimitations.push(`The explicitly queried path is excluded from automatic discovery (${fileSelection.reason}); ownership metadata remains available, but source evidence may be incomplete.`);
    if (selection.status === "unavailable") selectionLimitations.push("Repository selection could not be established; the context index was not published.");
    if (target !== undefined && !initial.existence.exists) {
      return { apiVersion: "monoatlas.agent-context/v1", status: "not-found", reason: "missing-path",
        query: { target: initial.relativePath, symbol: symbol ?? null }, candidates: [], fileSelection,
        limitations: selectionLimitations };
    }
    const cacheDirectory = defaultImportFactsCacheDirectory(repositoryRoot);
    const cache = openAnalysisCache({ root: repositoryRoot, config, selection });
    if (requireIndex && !cache) throw new Error("Cannot open the analysis cache for this repository.");
    try {
      const result = projectContext({ initial, config, repositoryRoot, targetPath, symbol, cacheDirectory, cache, selection,
        fileSelection, selectionLimitations });
      if (cache && !cache.commit() && !(selection.status === "unavailable" && !requireIndex)) continue;
      if (requireIndex && cache && !cache.stats.hits["context-index"] && !cache.stats.writes["context-index"]) {
        throw new Error("Could not publish a complete context index.");
      }
      if (requireIndex && cache && warmAnalysis && result.status !== "error") {
        warmAnalysis.onContextReady(result.status);
        const published = await warmWorkspaceIndex(repositoryRoot, config, cache.inventorySnapshot, warmAnalysis.signal);
        warmAnalysis.onComplete(published);
      }
      return Promise.resolve(result);
    } finally { cache?.close(); }
  }
  throw Object.assign(new Error("Repository inputs changed during context indexing. Retry after editing stops."),
    { code: "stale-inputs" });
}

function projectContext({ initial, config, repositoryRoot, targetPath, symbol, cacheDirectory, cache,
  selection, fileSelection, selectionLimitations }: {
  initial: ReturnType<typeof observeConfiguredInspectionTarget>; config: Config; repositoryRoot: string;
  targetPath: string | null; symbol?: string; cacheDirectory: string | undefined; cache: ReturnType<typeof openAnalysisCache>;
  selection: RepositorySelection; fileSelection: PathSelectionDecision; selectionLimitations: string[];
}) {
  const inventory = discoverCachedInventory({ root: repositoryRoot, config, cacheDirectory, selection }, cache);
  const projectResult = discoverWorkspaceProjects({ root: repositoryRoot, config, inventory });
  const resolver = cachedWorkspaceResolver({ root: repositoryRoot, config, inventory,
    projects: projectResult.projects, resolverContext: createResolverContext() }, cache);
  const testingSystem = resolveAgentTestingSystem(config);
  const testPaths = [...(inventory.testingFiles ?? [])]
    .filter(([, facts]) => facts.role === "test" && facts.executable)
    .map(([file]) => file);
  const sourceIndex = observeAgentContextSources({ root: repositoryRoot, target: targetPath, symbol,
    files: inventory.files, resolve: resolver.resolve, tests: testPaths, cache, projects: projectResult });
  resolver.persist?.();
  const declarations = sourceIndex.declarations ?? [];
  const matchingDeclarations = symbol ? declarations.filter((entry) => entry.name === symbol || entry.qualifiedName === symbol) : [];
  if (symbol && matchingDeclarations.length !== 1) return queryAgentContext({ target: targetPath, symbol, declarations,
    fileSelection: targetPath ? fileSelection : null, selectionLimitations });

  const selectedPath = matchingDeclarations[0]?.path ?? targetPath;
  if (!selectedPath) return queryAgentContext({ target: targetPath, symbol, declarations,
    fileSelection: targetPath ? fileSelection : null, selectionLimitations });
  const resolvedFileSelection = targetPath ? fileSelection : selection.classify(selectedPath, { ignores: config.tooling.ignores ?? [] });
  if (resolvedFileSelection.reason === "required-input" && isIgnoredPath(selectedPath, config.tooling.ignores ?? [])) {
    selectionLimitations.push("The selected symbol path is a required repository input but also matches tooling.ignores; required-input status does not establish that every provider includes it.");
  }
  const inspection = inspectResolvedPath(initial, config, selectedPath, resolvedFileSelection,
    inventory.files.find((file) => file.path === selectedPath));
  const selectedTesting = testingContext(testingSystem, inspection, selectedPath,
    sourceIndex.tests.map(({ path: testPath }) => testPath), inventory.testingFiles);
  let semantic: SemanticPortObservation | undefined;
  const portsAndAdapters = portGraphFor({ repositoryRoot, config, inspection, inventory,
    resolver: resolver.resolve, semanticPortTypes: () => (semantic ??= observeSemanticPortTypes(repositoryRoot, projectResult.projects)).types });
  if (semantic && !semantic.current()) throw Object.assign(new Error("Semantic TypeScript inputs changed during inspection."), { code: "stale-inputs" });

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
    fileSelection: resolvedFileSelection,
    selectionLimitations,
  });
}
