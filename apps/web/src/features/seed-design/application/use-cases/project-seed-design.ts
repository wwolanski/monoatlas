import { architectureDecisionCatalog as catalog, createSeedDesign, createSeedDesignFromPreset, createSeedProject, getSeedPresets, type ArchitectureInput } from "@repoatlas/analyzer/architecture";

import { architectureRequirementsEnabled } from "@web/shared/lib/architecture-requirements.js";

import type { SeedConfiguration } from "@web/features/seed-design/domain/seed-configuration.types.js";
import type { SeedDocument, SeedProjection } from "@web/features/seed-design/domain/seed-document.types.js";

const blueprint = "feature-layered";
const baseline = catalog.blueprints[blueprint];

export function createSeedDocument(): SeedDocument {
  const design = createSeedDesign();
  return {
    featureNames: ["orders"], activeFeatureName: "orders",
    configuration: {
      options: {
        decisions: {
          ...baseline.decisions,
          "state-binding": "hooks",
          "state-selectors": "directory",
          "ui-state-selectors": "directory",
          "ui-state-actions": "directory",
        },
        extensions: { ...baseline.extensions, "client-state": true, "ui-state": true },
      },
      featureConfigurations: {},
    },
    selection: { excluded: [], examples: [], starters: true }, selectionNotice: null,
    applications: structuredClone(design.applications), paths: { packages: design.paths.packages },
  };
}

/** Apply a repository recipe once, storing its expanded choices as ordinary editable configuration. */
export function createSeedDocumentFromPreset(id: string, current: SeedDocument): SeedDocument {
  const design = createSeedDesignFromPreset(id);
  const { architecture } = design;
  const recipe = getSeedPresets().find((preset) => id === preset.id || id === `${preset.id}@${preset.version}`);
  const extensions = { ...architecture.extensions };
  const featureConfigurations = Object.fromEntries(Object.entries(architecture.features).map(([name, feature]) => [name, {
    presets: { ...feature.presets },
    decisions: { ...feature.decisions },
    ...(Object.keys(feature.extensions ?? {}).length ? { extensions: { ...feature.extensions } } : {}),
  }]));

  return {
    featureNames: [...design.featureNames],
    activeFeatureName: design.featureNames[0],
    configuration: {
      options: {
        blueprint: architecture.blueprint,
        decisions: { ...catalog.blueprints[architecture.blueprint].decisions, ...architecture.decisions },
        extensions: { ...catalog.blueprints[architecture.blueprint].extensions, ...extensions },
      },
      featureConfigurations,
    },
    selection: {
      starters: design.selection.starters !== false,
      excluded: design.selection.excluded.map((item) => ({ ...item })),
      examples: design.selection.examples.map((item) => ({ ...item })),
    },
    selectionNotice: `Applied ${recipe?.label ?? id}. The expanded architecture choices and examples are editable.`,
    applications: current.applications,
    paths: { ...current.paths },
    ...(current.layers ? { layers: { ...current.layers } } : {}),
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
      .filter(([, configuration]) => Object.keys(configuration.presets).length || Object.keys(configuration.decisions).length || Object.keys(configuration.extensions ?? {}).length)),
  };
}

/** Retain the last usable preview while an in-progress edit is invalid. */
export function projectSeedDesign(document: SeedDocument, previous?: SeedProjection): SeedProjection {
  try {
    const design = createSeedDesign({
      architecture: { ...architectureFromConfiguration(document.configuration), ...(document.layers ? { layers: document.layers } : {}) },
      applications: document.applications, paths: document.paths,
      featureNames: document.featureNames.map((name) => name.trim()), selection: document.selection,
    });
    return { design, project: createSeedProject(design), error: null };
  } catch (error) {
    if (!previous) throw error;
    return { ...previous, error: error instanceof Error ? error.message : "The seed design has an invalid selection." };
  }
}
