import { createGlobalStateSeedSource } from "#src/features/seed/infrastructure/generation/global-state-seed-source.js";
import { createQuerySeedSource } from "#src/features/seed/infrastructure/generation/query-seed-source.js";
import { createXstateSeedSource } from "#src/features/seed/infrastructure/generation/xstate-seed-source.js";
import { createZustandSeedSource } from "#src/features/seed/infrastructure/generation/zustand-seed-source.js";

/** Seed integration adapters are selected by the library catalog's descriptor. */
export const seedRuntimeAdapters = Object.freeze({
  "tanstack-query": createQuerySeedSource,
  zustand: createZustandSeedSource,
  "global-state": createGlobalStateSeedSource,
  xstate: createXstateSeedSource,
});
