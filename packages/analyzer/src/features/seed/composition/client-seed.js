import { applicationCatalog } from "#src/features/architecture/domain/applications.js";
import testingCatalog from "#src/features/architecture/domain/client-testing-catalog.json" with { type: "json" };
import catalog from "#src/features/architecture/domain/decision-catalog.json" with { type: "json" };
import skeleton from "#src/features/architecture/domain/decision-skeleton.json" with { type: "json" };
import { libraryIntegrationCatalog } from "#src/features/architecture/domain/library-integrations.js";
import { seedDataFingerprint } from "#src/features/architecture/domain/seed-fingerprint.js";
import runtimeCatalog from "#src/features/architecture/domain/seed-runtime-catalog.json" with { type: "json" };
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
