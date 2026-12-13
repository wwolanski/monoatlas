import { workspaceEslintArgumentError } from "#src/features/analysis/application/analyze-workspace.js";
import type { WorkspaceContext, WorkspaceOperations } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { providerIdentity } from "#src/features/analysis/composition/provider-cache.js";
import { cacheDigest, openAnalysisCache } from "#src/features/repository/cache.js";
import { discoverCachedInventory } from "#src/features/repository/inventory.js";
import { createResolverContext } from "#src/features/repository/resolver.js";
import { cachedWorkspaceResolver, observeWorkspaceImports } from "#src/features/repository/workspace.js";

type Cache = ReturnType<typeof openAnalysisCache>;

type Observation = Parameters<WorkspaceOperations["observe"]>[0];
type ResolverInput = Pick<Observation, "root" | "config" | "resolverContext" | "inventory" | "projects">;
type ObservationOptions = Parameters<typeof observeWorkspaceImports>[0];

// The application passes the inventory and compiler project descriptors through unchanged.
export function resolverOptions(input: ResolverInput): ObservationOptions {
  return { ...input, resolverContext: input.resolverContext ?? createResolverContext() } as ObservationOptions & ResolverInput;
}

function cachedGraph(context: Observation, cache: Cache) {
  const input = resolverOptions(context);
  if (!cache || context.projectErrors.length) return observeWorkspaceImports(input);
  const key = cacheDigest(JSON.stringify([cache.snapshot, cache.installation, input.projects]));
  const stored = cache.get<ReturnType<typeof observeWorkspaceImports>>("graph", key);
  if (stored) return { ...stored, cache: { kind: "resolved-graph", hits: 1, memoryHits: 0, misses: 0, writes: 0, ignored: 0 } };
  const resolver = cachedWorkspaceResolver(input, cache);
  const graph = observeWorkspaceImports({ ...input, resolver });
  resolver.persist?.();
  if (!graph.errors.length && !graph.prerequisites.length) cache.put("graph", key, graph);
  return graph;
}

/** A run owns one immutable cache generation. Publication follows the freshness checks. */
export function workspaceCache(context: WorkspaceContext): Pick<WorkspaceOperations, "discover" | "observe" | "providerIdentity" | "finish"> & { cache: Cache } {
  const enabled = context.cacheDirectory !== null && ["check", "typecheck"].includes(context.command) &&
    !workspaceEslintArgumentError(context.command, context.eslintArgs ?? []);
  const cache = enabled ? openAnalysisCache({ ...context, cacheDirectory: context.cacheDirectory ?? undefined, providers: true }) : null;
  return {
    cache,
    discover: (input) => discoverCachedInventory(input as WorkspaceContext & Parameters<typeof discoverCachedInventory>[0], cache),
    observe: (input) => cachedGraph(input, cache),
    providerIdentity: (inputs) => providerIdentity(cache, context, inputs),
    finish: (allowWrite, performance) => {
      if (!cache) return true;
      performance.cache = cache.stats;
      const stable = cache.commit(allowWrite && !context.signal?.aborted);
      return !stable && cache.stats.freshness === "unknown" ? "unknown" : stable;
    },
  };
}
