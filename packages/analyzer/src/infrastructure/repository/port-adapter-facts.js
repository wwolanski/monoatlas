import { PortAdapterFactCollector } from "#src/infrastructure/repository/port-adapter/collector.js";
import {
  collectAdapterPoints,
  collectInfrastructureImplementations,
  collectPortDeclarations,
} from "#src/infrastructure/repository/port-adapter/roles.js";
import {
  collectApplicationUses,
  collectCompositionRelations,
  collectUiBindings,
} from "#src/infrastructure/repository/port-adapter/relations.js";

/** Collect static, versioned ports-and-adapters facts for a repository observation. */
export function collectPortAdapterFacts({ root, settings, references, files, sources } = {}) {
  const collector = new PortAdapterFactCollector({ root, settings, references, files, sources });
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
  return {
    apiVersion: "repoatlas.ports-and-adapters/v1",
    status: collector.unknown.length > 0 ? "unknown" : "observed",
    symbols: [...collector.symbols.values()].sort((left, right) => left.id.localeCompare(right.id)),
    relations: collector.relations.sort((left, right) =>
      `${left.kind}:${left.source}:${left.target}:${left.location.file}:${left.location.line}`
        .localeCompare(`${right.kind}:${right.source}:${right.target}:${right.location.file}:${right.location.line}`)),
    adapterPoints: collector.adapterPoints.sort((left, right) => left.symbolId.localeCompare(right.symbolId)),
    unknown: collector.unknown.sort((left, right) =>
      `${left.file}:${left.line}:${left.column}:${left.reason}`
        .localeCompare(`${right.file}:${right.line}:${right.column}:${right.reason}`)),
  };
}

function pathRoot(root, settings) {
  return root ?? settings?.root ?? process.cwd();
}
