import type { ResolverContext } from "#src/features/repository/application/ports/in/types/module-resolution-settings-port.js";

/**
 * Mutable repository observations belong to one run, never to the process.
 * Owners create a new context at every observation boundary, including after writes.
 * This is a cache lifetime, not a transactional filesystem snapshot.
 *
 * The cache function closes over the data so ESLint can merge settings without
 * cloning Maps or exposing cached observations in its configuration serialization.
 */
export function createResolverContext(): ResolverContext {
  const caches = new Map<string, unknown>();
  return {
    cache<T>(name: string, initialize: () => T): T {
      if (!caches.has(name)) caches.set(name, initialize());
      return caches.get(name) as T;
    },
  };
}
