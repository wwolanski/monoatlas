import { createSeedProject } from "#src/features/seed/application/seed-project.js";
import { composeRepositorySeed } from "#src/features/seed/infrastructure/generation/repository-seed.js";
import { seedRuntimeAdapters } from "#src/features/seed/infrastructure/generation/seed-runtime-adapters.js";
import { createSeedRuntime } from "#src/features/seed/infrastructure/generation/seed-runtime.js";
import { createSeedTooling } from "#src/features/seed/infrastructure/generation/seed-tooling.js";
import { createSeedDesign, getArchitectureSeedPlan, getSeedCatalogFingerprint, type SeedProject } from "@monoatlas/analyzer/architecture";

type RuntimeInputs = Parameters<typeof createSeedRuntime>;
const applicationOperations = {
  getSeedCatalogFingerprint,
  getArchitectureSeedPlan,
  createSeedTooling,
  composeRepositorySeed,
  createSeedRuntime: (design: RuntimeInputs[0], references: RuntimeInputs[1], entries: RuntimeInputs[2], tooling: RuntimeInputs[3]) =>
    createSeedRuntime(design, references, entries, tooling, seedRuntimeAdapters),
};

export function createApplicationProject(): SeedProject {
  const design = createSeedDesign({ featureNames: ["orders"] });
  return createSeedProject(design, applicationOperations);
}
