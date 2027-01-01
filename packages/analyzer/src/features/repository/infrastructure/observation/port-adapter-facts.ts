import path from "node:path";

import ts from "typescript";

import type { PortAdapterGraph } from "#src/features/architecture/index.js";
import { serverOwnerIdentity, serverPortAdapterReferences } from "#src/features/repository/domain/server-port-references.js";
import type { ServerContext } from "#src/features/repository/domain/server-port-references.types.js";
import { PortAdapterFactCollector } from "#src/features/repository/infrastructure/observation/port-adapter/collector.js";
import type { CollectedSymbol, CollectorOptions, UnknownFact } from "#src/features/repository/infrastructure/observation/port-adapter/collector.types.js";
import { collectCompositionRelations } from "#src/features/repository/infrastructure/observation/port-adapter/composition-relations.js";
import { collectInboundContracts, collectPublicPortSignatures } from "#src/features/repository/infrastructure/observation/port-adapter/contracts.js";
import {
  collectApplicationUses,
  collectUiBindings,
} from "#src/features/repository/infrastructure/observation/port-adapter/relations.js";
import {
  collectAdapterPoints,
  collectInfrastructureImplementations,
  collectPortDeclarations,
} from "#src/features/repository/infrastructure/observation/port-adapter/roles.js";

interface ObservedPortGraph {
  apiVersion: "monoatlas.ports-and-adapters/v1";
  status: "observed" | "unknown";
  symbols: CollectedSymbol[];
  relations: PortAdapterFactCollector["relations"];
  adapterPoints: PortAdapterFactCollector["adapterPoints"];
  portContracts: PortAdapterFactCollector["portContracts"];
  uses: PortAdapterFactCollector["uses"];
  bindings: PortAdapterFactCollector["bindings"];
  compositionEntries: PortAdapterFactCollector["compositionEntries"];
  contracts?: {
    inboundContracts: ReturnType<typeof collectInboundContracts>;
    publicSignatures: ReturnType<typeof collectPublicPortSignatures>;
  };
  unknown: UnknownFact[];
}

/** Collect port and adapter facts for explicitly owned server module boundaries. */
export function collectServerPortAdapterFactsWith(useCollectPortAdapterFacts: typeof collectPortAdapterFacts, { root, settings, semanticPortTypes, files, sources, boundaryContexts = [], resolveTypeSpecifier, contractFiles }: CollectorOptions & { boundaryContexts?: readonly ServerContext[] } = {}): ObservedPortGraph & Pick<PortAdapterGraph, "boundaries"> {
  const references = serverPortAdapterReferences(boundaryContexts);
  const nodes = references[0].nodes;
  const ownerByIdentity = new Map(boundaryContexts.map(({ applicationId, unitId, workspaceId }) => [
    serverOwnerIdentity(applicationId, unitId, workspaceId), { kind: "business-unit" as const, applicationId, unitId, workspaceId },
  ]));
  const graph = useCollectPortAdapterFacts({ root, settings, semanticPortTypes, references, files, sources, resolveTypeSpecifier, contractFiles });
  const boundaries = boundaryContexts.flatMap((context) => {
    const owner = serverOwnerIdentity(context.applicationId, context.unitId, context.workspaceId);
    const repositoryOwner = ownerByIdentity.get(owner);
    return (context.boundaries ?? []).map((boundary) => ({
      owner,
      nodeId: boundary.nodeId,
      path: boundary.path,
      role: boundary.role,
      responsibility: boundary.responsibility ?? boundary.nodeId,
      ...(["feature.ports-in-dir", "feature.adapters-in-dir"].includes(boundary.nodeId) ? { direction: "in" as const } :
        ["feature.ports-out-dir", "feature.adapters-out-dir"].includes(boundary.nodeId) ? { direction: "out" as const } : {}),
      provenance: boundary.provenance ?? [],
      repositoryOwner,
    }));
  });
  const symbols = graph.symbols.map((symbol) => ({
    ...symbol,
    repositoryOwner: ownerByIdentity.get(symbol.owner),
  }));
  const bindings = graph.bindings.map((binding) => ({
    ...binding,
    repositoryOwner: ownerByIdentity.get(binding.owner),
  }));
  const unknown = graph.unknown.map((entry) => {
    const owner = entry.owner ?? nodes
      .filter((node) => entry.file === node.path || entry.file.startsWith(`${node.path}/`))
      .sort((left, right) => right.path.length - left.path.length)[0]?.owner;
    return owner ? { ...entry, repositoryOwner: ownerByIdentity.get(owner) } : entry;
  });
  return { ...graph, boundaries, symbols, bindings, unknown };
}

export function collectPortAdapterFactsWith(Collector: typeof PortAdapterFactCollector, { root, settings, semanticPortTypes, references, files, sources, resolveTypeSpecifier, contractFiles }: CollectorOptions = {}): ObservedPortGraph {
  const collector = new Collector({ root, settings, semanticPortTypes, references, files, sources, resolveTypeSpecifier });
  if (collector.files.length === 0) {
    collector.addUnknown(pathRoot(root, settings), null, "no-source-files-provided");
  } else {
    for (const file of collector.files) {
      if (!collector.loadFile(file)) collector.addUnknown(file, null, "source-file-unavailable");
    }
    collectPortDeclarations(collector);
    collectAdapterPoints(collector);
    collectInfrastructureImplementations(collector);
    collectApplicationUses(collector);
    collectUiBindings(collector);
    collectCompositionRelations(collector);
    const contextFor = (file: string): "production" | "test" => /(?:^|\/)(?:tests?|__tests__)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file)
      ? "test" : "production";
    for (const binding of collector.bindings) for (const port of binding.ports) {
      const candidate = binding.candidates[0]?.symbolId;
      collector.addUse({ owner: binding.owner, port, sourceSymbol: binding.composition,
        ...(candidate ? { candidateSymbol: candidate } : {}), site: binding.location, kind: "invocation",
        context: contextFor(binding.location.file), status: binding.status === "unknown" ? "unknown" : "observed",
        ...(binding.reason ? { reason: binding.reason } : {}) });
      for (const forwarded of binding.candidates.filter(({ kind }) => kind === "forwarded")) {
        collector.addUse({ owner: binding.owner, port, sourceSymbol: binding.composition,
          candidateSymbol: forwarded.symbolId, site: binding.location, kind: "forwarding",
          context: contextFor(binding.location.file), status: binding.status === "unknown" ? "unknown" : "observed",
          ...(binding.reason ? { reason: binding.reason } : {}) });
      }
    }
    for (const file of collector.files) {
      const module = collector.loader.load(file);
      const records = collector.loadFile(file);
      if (!module || !records) continue;
      for (const [localName, imported] of records.imports) {
        if (imported.typeOnly) continue;
        const origin = collector.resolveExportFrom(module, imported.name, imported);
        if (origin.status !== "resolved") continue;
        const candidate = collector.adapterPoints.find(({ symbolId }) => symbolId === collector.symbolId(
          collector.boundary(origin.file, "feature.adapters-dir")?.owner ?? "", origin.file, origin.name));
        if (!candidate) continue;
        const declaration = module.sourceFile.statements.find((statement) => ts.isImportDeclaration(statement) &&
          ts.isStringLiteral(statement.moduleSpecifier) && statement.moduleSpecifier.text === imported.from &&
          statement.importClause && (statement.importClause.name?.text === localName ||
            statement.importClause.namedBindings && (ts.isNamespaceImport(statement.importClause.namedBindings)
              ? statement.importClause.namedBindings.name.text === localName
              : statement.importClause.namedBindings.elements.some((item) => item.name.text === localName))));
        if (!declaration) continue;
        for (const port of candidate.ports) collector.addUse({ owner: candidate.owner ?? "", port,
          candidateSymbol: candidate.symbolId, site: collector.location(file, declaration), kind: "import",
          context: contextFor(file), status: candidate.status === "unknown" ? "unknown" : "observed",
          ...(candidate.reason ? { reason: candidate.reason } : {}) });
      }
    }
  }
  // The graph uses the normal observation scope. Checker contracts use production sources.
  const contractFileSet = contractFiles && new Set(contractFiles.map((file) => path.resolve(collector.root, file)));
  if (contractFileSet) collector.files = collector.files.filter((file) => contractFileSet.has(file));
  const inboundContracts = collectInboundContracts(collector).filter(({ symbol }) =>
    !contractFileSet || contractFileSet.has(path.resolve(collector.root, symbol.file)));
  const contracts = contractFileSet ? { inboundContracts, publicSignatures: collectPublicPortSignatures(collector) } : null;
  return {
    apiVersion: "monoatlas.ports-and-adapters/v1" as const,
    status: collector.unknown.length > 0 ? "unknown" as const : "observed" as const,
    symbols: [...collector.symbols.values()].sort((left, right) => left.id.localeCompare(right.id)),
    relations: collector.relations.sort((left, right) =>
      `${left.kind}:${left.source}:${left.target}:${left.location.file}:${left.location.line}`
        .localeCompare(`${right.kind}:${right.source}:${right.target}:${right.location.file}:${right.location.line}`)),
    adapterPoints: collector.adapterPoints.sort((left, right) => left.symbolId.localeCompare(right.symbolId)),
    portContracts: collector.portContracts.sort((left, right) => left.id.localeCompare(right.id)),
    uses: collector.uses.sort((left, right) => `${left.port}:${left.site.file}:${left.site.line}:${left.kind}`
      .localeCompare(`${right.port}:${right.site.file}:${right.site.line}:${right.kind}`)),
    bindings: collector.bindings,
    compositionEntries: collector.compositionEntries,
    ...(contracts ? { contracts } : {}),
    unknown: collector.unknown.sort((left, right) =>
      `${left.file}:${left.line}:${left.column}:${left.reason}`
        .localeCompare(`${right.file}:${right.line}:${right.column}:${right.reason}`)),
  };
}

export const collectPortAdapterFacts = collectPortAdapterFactsWith.bind(undefined, PortAdapterFactCollector);

function pathRoot(root: string | undefined, settings: CollectorOptions["settings"]) {
  return root ?? settings?.root ?? process.cwd();
}
