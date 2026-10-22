import { architectureDecisionCatalog as catalog, createSeedDesign, createSeedProject, type ArchitectureInput } from "@repoatlas/analyzer/architecture";

import { architectureRequirementsEnabled } from "@web/shared/lib/architecture-requirements.js";

import type { SeedConfiguration } from "@web/features/seed-design/domain/seed-configuration.types.js";
import type { SeedDocument, SeedProjection } from "@web/features/seed-design/domain/seed-document.types.js";

const blueprint = "feature-layered";
const baseline = catalog.blueprints[blueprint];

export function createSeedDocument(): SeedDocument {
  const design = createSeedDesign();
  return {
    featureNames: ["orders"], activeFeatureName: "orders",
    configuration: { options: { decisions: { ...baseline.decisions }, extensions: { ...baseline.extensions } }, featureConfigurations: {} },
    selection: { excluded: [], examples: [] }, selectionNotice: null,
    applications: structuredClone(design.applications), paths: { packages: design.paths.packages },
  };
}

export function architectureFromConfiguration({ options, featureConfigurations }: SeedConfiguration): ArchitectureInput {
  return {
    blueprint,
    decisions: Object.fromEntries(Object.entries(catalog.decisions)
      .filter(([id, definition]) => architectureRequirementsEnabled(definition.requires, options.extensions) && options.decisions[id] !== baseline.decisions[id])
      .map(([id]) => [id, options.decisions[id]])),
    extensions: Object.fromEntries(Object.entries(catalog.extensions)
      .filter(([id]) => options.extensions[id] !== baseline.extensions[id])
      .map(([id]) => [id, options.extensions[id]])),
    features: Object.fromEntries(Object.entries(featureConfigurations)
      .filter(([, configuration]) => Object.keys(configuration.presets).length || Object.keys(configuration.decisions).length)),
  };
}

/** Retain the last usable preview while an in-progress edit is invalid. */
export function projectSeedDesign(document: SeedDocument, previous?: SeedProjection): SeedProjection {
  try {
    const design = createSeedDesign({
      architecture: architectureFromConfiguration(document.configuration),
      applications: document.applications, paths: document.paths,
      featureNames: document.featureNames.map((name) => name.trim()), selection: document.selection,
    });
    return { design, project: createSeedProject(design), error: null };
  } catch (error) {
    if (!previous) throw error;
    return { ...previous, error: error instanceof Error ? error.message : "The seed design has an invalid selection." };
  }
}
