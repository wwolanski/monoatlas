import type { AnalysisCache } from "#src/features/repository/infrastructure/observation/analysis-cache.js";
import { cacheDigest } from "#src/features/repository/infrastructure/observation/analysis-snapshot.js";
import type { ResolverOptions, Resolution } from "#src/features/repository/infrastructure/observation/workspace-resolver.js";
import { createWorkspaceResolver } from "#src/features/repository/infrastructure/observation/workspace-resolver.js";

/**
 * Import resolution depends on candidate paths, manifests, project membership
 * and host policy. Editing a function body preserves those inputs. A query
 * that hits its entire index never needs to load this second-level map.
 */
export function cachedWorkspaceResolver(input: ResolverOptions, cache?: AnalysisCache | null): ReturnType<typeof createWorkspaceResolver> & { persist?(): void } {
  const { inventory, projects, resolverContext } = input;
  const resolver = createWorkspaceResolver({ ...input, observeFile: cache?.observeFile });
  if (!cache) return resolver;
  let key: string | undefined;
  let initialSize = 0;
  const resolutions = resolverContext.cache("workspace-resolution", () => new Map<string, Resolution>());
  return {
    ...resolver,
    resolve(request: Parameters<typeof resolver.resolve>[0]) {
      if (!key) {
        key = cacheDigest(JSON.stringify([cache.layout, inventory.nodes, inventory.files, projects]));
        const previous = cache.get<Map<string, Resolution>>("resolutions", key);
        if (previous) {
          for (const [id, value] of previous) resolutions.set(id, value);
        }
        initialSize = resolutions.size;
      }
      return resolver.resolve(request);
    },
    persist() {
      if (key && resolutions.size > initialSize) cache.put("resolutions", key, resolutions);
    },
  };
}
