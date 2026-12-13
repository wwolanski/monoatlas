import path from "node:path";

import type { PortAdapterGraph } from "#src/features/architecture/index.js";
import { PortAdapterFactCollector, type CollectedSymbol, type CollectorOptions, type UnknownFact } from "#src/features/repository/infrastructure/observation/port-adapter/collector.js";
import { collectInboundContracts, collectPublicPortSignatures } from "#src/features/repository/infrastructure/observation/port-adapter/contracts.js";
import {
  collectApplicationUses,
  collectCompositionRelations,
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
  bindings: PortAdapterFactCollector["bindings"];
  compositionEntries: PortAdapterFactCollector["compositionEntries"];
  contracts?: {
    inboundContracts: ReturnType<typeof collectInboundContracts>;
    publicSignatures: ReturnType<typeof collectPublicPortSignatures>;
  };
  unknown: UnknownFact[];
}

interface ServerContext {
  applicationId: string; workspaceId: string; unitId: string;
  publicEntry?: string | null;
  boundaries: readonly {
    nodeId: string; path: string; role: string; direction?: string;
    responsibility?: string; provenance?: PortAdapterGraph["boundaries"][number]["provenance"];
  }[];
}

/** Collect static, versioned ports-and-adapters facts for a repository observation. */
export function collectPortAdapterFacts({ root, settings, references, files, sources, resolveTypeSpecifier, contractFiles }: CollectorOptions = {}): ObservedPortGraph {
  return collectFacts({ root, settings, references, files, sources, resolveTypeSpecifier, contractFiles });
}

/** Project qualified server ownership into the common port recognizer's boundaries. */
export function serverPortAdapterReferences(boundaryContexts: readonly ServerContext[] = []): { nodes: { direction?: string | undefined; nodeId: string; owner: string; path: string; role: string; kind: string; }[]; }[] {
  const nodes = [];
  for (const context of boundaryContexts) {
    const { applicationId, unitId, workspaceId } = context ?? {};
    if (![applicationId, unitId, workspaceId].every((value) => typeof value === "string" && value.length > 0)) {
      throw new TypeError("Server port boundary contexts require applicationId, unitId, and workspaceId.");
    }
    const owner = serverOwnerIdentity(applicationId, unitId, workspaceId);
    if (context.publicEntry) {
      nodes.push({ nodeId: "feature.public-entry", owner, path: context.publicEntry, role: "public", kind: "file" });
    }
    for (const boundary of context.boundaries ?? []) {
      const nodeId = boundary.nodeId === "module.presentation" ? "feature.ui" : boundary.nodeId;
      const role = boundary.nodeId === "module.presentation" ? "ui" : boundary.role;
      nodes.push({ nodeId, owner, path: boundary.path, role, kind: "directory",
        ...(boundary.direction ? { direction: boundary.direction } : {}) });
    }
  }
  return [{ nodes }];
}

/** Collect port and adapter facts for explicitly owned server module boundaries. */
export function collectServerPortAdapterFacts({ root, settings, files, sources, boundaryContexts = [], resolveTypeSpecifier, contractFiles }: CollectorOptions & { boundaryContexts?: readonly ServerContext[] } = {}): ObservedPortGraph & Pick<PortAdapterGraph, "boundaries"> {
  const references = serverPortAdapterReferences(boundaryContexts);
  const nodes = references[0].nodes;
  const ownerByIdentity = new Map(boundaryContexts.map(({ applicationId, unitId, workspaceId }) => [
    serverOwnerIdentity(applicationId, unitId, workspaceId), { kind: "business-unit" as const, applicationId, unitId, workspaceId },
  ]));
  const graph = collectFacts({ root, settings, references, files, sources, resolveTypeSpecifier, contractFiles });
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

function collectFacts({ root, settings, references, files, sources, resolveTypeSpecifier, contractFiles }: CollectorOptions = {}): ObservedPortGraph {
  const collector = new PortAdapterFactCollector({ root, settings, references, files, sources, resolveTypeSpecifier });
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
    bindings: collector.bindings,
    compositionEntries: collector.compositionEntries,
    ...(contracts ? { contracts } : {}),
    unknown: collector.unknown.sort((left, right) =>
      `${left.file}:${left.line}:${left.column}:${left.reason}`
        .localeCompare(`${right.file}:${right.line}:${right.column}:${right.reason}`)),
  };
}

function serverOwnerIdentity(applicationId: string, unitId: string, workspaceId: string) {
  return `server:${encodeURIComponent(JSON.stringify([applicationId, unitId, workspaceId]))}`;
}

function pathRoot(root: string | undefined, settings: CollectorOptions["settings"]) {
  return root ?? settings?.root ?? process.cwd();
}
