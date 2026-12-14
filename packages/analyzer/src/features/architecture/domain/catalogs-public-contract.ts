import clientTestingCatalogData from "#src/features/architecture/domain/client-testing-catalog.json" with { type: "json" };
import decisionCatalogData from "#src/features/architecture/domain/decision-catalog.json" with { type: "json" };
import decisionSkeletonData from "#src/features/architecture/domain/decision-skeleton.json" with { type: "json" };
import type { SeedRuntime, SeedRuntimeAdapter } from "#src/features/architecture/domain/seed-model.types.js";
import seedPresetCatalogData from "#src/features/architecture/domain/seed-preset-catalog.json" with { type: "json" };
import seedRuntimeCatalogData from "#src/features/architecture/domain/seed-runtime-catalog.json" with { type: "json" };
import serverRuntimeCatalogData from "#src/features/architecture/domain/server-runtime-catalog.json" with { type: "json" };
import systemIntegrationCatalogData from "#src/features/architecture/domain/system-integration-catalog.json" with { type: "json" };

export const clientTestingCatalog = clientTestingCatalogData;
export const decisionCatalog = decisionCatalogData;
export const decisionSkeleton = decisionSkeletonData;
export const seedPresetCatalog = seedPresetCatalogData;
export const seedRuntimeCatalog = seedRuntimeCatalogData;
export const serverRuntimeCatalog = serverRuntimeCatalogData;
export const systemIntegrationCatalog = systemIntegrationCatalogData;

export const publicSystemIntegrationCatalog: Readonly<Record<string, unknown>> = systemIntegrationCatalog;
export const publicSeedRuntimeCatalog: Readonly<Record<SeedRuntime, SeedRuntimeAdapter>> = seedRuntimeCatalog;
