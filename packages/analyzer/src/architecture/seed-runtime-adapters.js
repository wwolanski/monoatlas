import { createQuerySeedSource } from "#src/architecture/query-seed-source.js";
import { createXstateSeedSource } from "#src/architecture/xstate-seed-source.js";
import { createZustandSeedSource } from "#src/architecture/zustand-seed-source.js";
import { createGlobalStateSeedSource } from "#src/architecture/global-state-seed-source.js";

/** Seed integration adapters are selected by the library catalog's descriptor. */
export const seedRuntimeAdapters = Object.freeze({
  "tanstack-query": createQuerySeedSource,
  zustand: createZustandSeedSource,
  "global-state": createGlobalStateSeedSource,
  xstate: createXstateSeedSource,
});
