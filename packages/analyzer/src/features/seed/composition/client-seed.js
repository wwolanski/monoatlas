import {
  clientTestingCatalog as testingCatalog, decisionCatalog as catalog, decisionSkeleton as skeleton,
  seedRuntimeCatalog as runtimeCatalog,
} from "#src/features/architecture/catalogs.js";
import { applicationCatalog, libraryIntegrationCatalog } from "#src/features/architecture/index.js";
import { seedDataFingerprint } from "#src/features/architecture/primitives.js";
import { getArchitectureSeedPlan as plan } from "#src/features/seed/application/seed-plan.js";
import { createSeedDesignFromPreset as preset } from "#src/features/seed/application/seed-presets.js";
import { createSeedDesign as design, createSeedProject as project } from "#src/features/seed/application/seed-project.js";
import { composeRepositorySeed } from "#src/features/seed/infrastructure/adapters/out/generation/repository-seed.js";
import { seedRuntimeAdapters } from "#src/features/seed/infrastructure/adapters/out/generation/seed-runtime-adapters.js";
import { createSeedRuntime as runtime } from "#src/features/seed/infrastructure/adapters/out/generation/seed-runtime.js";
import { renderSeedTemplate } from "#src/features/seed/infrastructure/adapters/out/generation/seed-template.js";
import templates from "#src/features/seed/infrastructure/adapters/out/generation/seed-templates.json" with { type: "json" };
import { createSeedTooling } from "#src/features/seed/infrastructure/adapters/out/generation/seed-tooling.js";

// These inputs are shipped with the renderer and shared by every design it opens.
let installedCatalogFingerprint;
export function getSeedCatalogFingerprint() {
  return installedCatalogFingerprint ??= seedDataFingerprint({ catalog, skeleton, templates, runtimeCatalog, libraryIntegrationCatalog, testingCatalog, applicationCatalog, toolingVersion: 12 });
}

/** Rendering ports are synchronous pure functions; no dependency installs or tool execution. */
const operations = {
  getSeedCatalogFingerprint,
  getArchitectureSeedPlan,
  createSeedTooling,
  composeRepositorySeed,
  createSeedRuntime: (design, references, entries, tooling, connectedInventory) => runtime(design, references, entries, tooling, seedRuntimeAdapters, connectedInventory),
};

export function getArchitectureSeedPlan(reference, options) {
  return plan(reference, options, { renderTemplate: renderSeedTemplate });
}

export function createSeedDesign(options) {
  return design(options, operations);
}

export function createSeedProject(input) {
  return project(input, operations);
}

/** Render owner-local client files for the repository seed composer. */
export function createClientSeedProject(input, connectedInventory) {
  return project(input, operations, { compose: false, connectedInventory, allowEmptyFeatures: true });
}

export function createSeedDesignFromPreset(id, overrides) {
  return preset(id, overrides, { createSeedDesign });
}
