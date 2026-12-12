import { cacheDigest } from "#src/features/repository/infrastructure/adapters/out/analysis-snapshot.js";
import { createWorkspaceResolver } from "#src/features/repository/infrastructure/adapters/out/workspace-resolver.js";

/**
 * Import resolution depends on candidate paths, manifests, project membership
 * and host policy. Editing a function body preserves those inputs. A query
 * that hits its entire index never needs to load this second-level map.
 */
export function cachedWorkspaceResolver(input, cache) {
  const { inventory, projects, resolverContext } = input;
  const resolver = createWorkspaceResolver({ ...input, observeFile: cache?.observeFile });
  if (!cache) return resolver;
  let key;
  let initialSize;
  const resolutions = resolverContext.cache("workspace-resolution", () => new Map());
  return {
    ...resolver,
    resolve(request) {
      if (!key) {
        key = cacheDigest(JSON.stringify([cache.layout, inventory.nodes, inventory.files, projects]));
        const previous = cache.get("resolutions", key);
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
