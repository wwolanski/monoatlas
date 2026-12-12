import { workspaceEslintArgumentError } from "#src/features/analysis/application/analyze-workspace.js";
import { providerIdentity } from "#src/features/analysis/composition/provider-cache.js";
import { discoverCachedInventory } from "#src/features/repository/composition/cached-inventory.js";
import { openAnalysisCache } from "#src/features/repository/infrastructure/adapters/out/analysis-cache.js";
import { cacheDigest } from "#src/features/repository/infrastructure/adapters/out/analysis-snapshot.js";
import { cachedWorkspaceResolver } from "#src/features/repository/infrastructure/adapters/out/cached-workspace-resolver.js";
import { observeWorkspaceImports } from "#src/features/repository/infrastructure/adapters/out/workspace-imports.js";

function cachedGraph(input, cache) {
  if (!cache || input.projectErrors.length) return observeWorkspaceImports(input);
  const key = cacheDigest(JSON.stringify([cache.snapshot, cache.installation, input.projects]));
  const stored = cache.get("graph", key);
  if (stored) return { ...stored, cache: { kind: "resolved-graph", hits: 1, memoryHits: 0, misses: 0, writes: 0, ignored: 0 } };
  const resolver = cachedWorkspaceResolver(input, cache);
  const graph = observeWorkspaceImports({ ...input, resolver });
  resolver.persist();
  if (!graph.errors.length && !graph.prerequisites.length) cache.put("graph", key, graph);
  return graph;
}

/** A run owns one immutable cache generation. Publication follows the freshness checks. */
export function workspaceCache(context) {
  const enabled = context.cacheDirectory !== null && ["check", "typecheck"].includes(context.command) &&
    !workspaceEslintArgumentError(context.command, context.eslintArgs ?? []);
  const cache = enabled ? openAnalysisCache({ ...context, providers: true }) : null;
  return {
    cache,
    discover: (input) => discoverCachedInventory(input, cache),
    observe: (input) => cachedGraph(input, cache),
    providerIdentity: (inputs) => providerIdentity(cache, context, inputs),
    finish: (allowWrite, performance) => {
      if (!cache) return true;
      performance.cache = cache.stats;
      return cache.commit(allowWrite && !context.signal?.aborted);
    },
  };
}
