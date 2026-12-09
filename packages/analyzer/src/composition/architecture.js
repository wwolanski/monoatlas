import { compareArchitectureChange as compare, compareArchitectureTransitions as transitions } from "#src/application/changes/change-comparison.js";
import { getArchitectureSeedPlan as plan } from "#src/application/seed/seed-plan.js";
import { createSeedDesignFromPreset as preset } from "#src/application/seed/seed-presets.js";
import { createSeedDesign as design, createSeedProject as project } from "#src/application/seed/seed-project.js";
import { compareArchitectureContracts } from "#src/composition/decision-preview.js";
import { applicationCatalog } from "#src/domain/architecture/applications.js";
import testingCatalog from "#src/domain/architecture/client-testing-catalog.json" with { type: "json" };
import catalog from "#src/domain/architecture/decision-catalog.json" with { type: "json" };
import skeleton from "#src/domain/architecture/decision-skeleton.json" with { type: "json" };
import { libraryIntegrationCatalog } from "#src/domain/architecture/library-integrations.js";
import { seedDataFingerprint } from "#src/domain/architecture/seed-fingerprint.js";
import runtimeCatalog from "#src/domain/architecture/seed-runtime-catalog.json" with { type: "json" };
import { composeRepositorySeed } from "#src/infrastructure/generation/repository-seed.js";
import { seedRuntimeAdapters } from "#src/infrastructure/generation/seed-runtime-adapters.js";
import { createSeedRuntime as runtime } from "#src/infrastructure/generation/seed-runtime.js";
import { renderSeedTemplate } from "#src/infrastructure/generation/seed-template.js";
import templates from "#src/infrastructure/generation/seed-templates.json" with { type: "json" };
import { createSeedTooling } from "#src/infrastructure/generation/seed-tooling.js";

// These inputs are shipped with the renderer and shared by every design it opens.
let installedCatalogFingerprint;
export function getSeedCatalogFingerprint() {
  return installedCatalogFingerprint ??= seedDataFingerprint({ catalog, skeleton, templates, runtimeCatalog, libraryIntegrationCatalog, testingCatalog, applicationCatalog, toolingVersion: 12 });
}

export function compareArchitectureTransitions(options) {
  return transitions(options, { getArchitectureSeedPlan, compareArchitectureContracts });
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

export function compareArchitectureChange(input) {
  return compare(input, { getArchitectureSeedPlan, compareArchitectureContracts });
}
