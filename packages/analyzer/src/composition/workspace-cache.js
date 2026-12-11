import { discoverCachedInventory } from "#src/composition/cached-inventory.js";
import { providerIdentity } from "#src/composition/provider-cache.js";
import { openAnalysisCache } from "#src/infrastructure/repository/analysis-cache.js";
import { cacheDigest } from "#src/infrastructure/repository/analysis-snapshot.js";
import { cachedWorkspaceResolver } from "#src/infrastructure/repository/cached-workspace-resolver.js";
import { observeWorkspaceImports } from "#src/infrastructure/repository/workspace-imports.js";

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
  const enabled = context.cacheDirectory !== null && ["check", "typecheck"].includes(context.command) && !context.eslintArgs?.includes("--fix");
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
