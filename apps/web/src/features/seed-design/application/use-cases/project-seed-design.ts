import { architectureDecisionCatalog, createSeedDesign, createSeedDesignFromPreset, createSeedProject, getSeedPresets, projectOwnerArchitecture, type ArchitectureInput, type ExplicitArchitecture } from "@monoatlas/analyzer/architecture";

import { activeDecisions } from "@web/features/seed-design/domain/seed-configuration.js";
import type { SeedConfiguration } from "@web/features/seed-design/domain/seed-configuration.types.js";
import type { SeedDocument, SeedProjection } from "@web/features/seed-design/domain/seed-document.types.js";

const blueprint = "feature-layered";
const baseline = architectureDecisionCatalog.blueprints[blueprint];

function editorArchitecture(architecture: ExplicitArchitecture): ArchitectureInput & {
  layers?: Record<string, string>;
  extensions: NonNullable<ArchitectureInput["extensions"]>;
  features: Record<string, NonNullable<ArchitectureInput["features"]>[string] & { decisions: Record<string, string> }>;
} {
  return {
    blueprint: architecture.blueprint, layers: architecture.layers, extensions: architecture.extensions,
    decisions: Object.fromEntries(Object.entries(architecture.decisions).filter((entry): entry is [string, string] => entry[1] !== null)),
    features: Object.fromEntries(Object.entries(architecture.features ?? {}).map(([id, feature]) => [id, {
      presets: feature.presets, extensions: feature.extensions,
      decisions: Object.fromEntries(Object.entries(feature.decisions).filter((entry): entry is [string, string] => entry[1] !== null)),
    }])),
  };
}

export function createSeedDocument(): SeedDocument {
  const design = createSeedDesign({ featureNames: ["orders"] });
  const featureNames = Object.keys(design.architecture.features);
  if (!featureNames.length) featureNames.push("orders");
  return {
    featureNames, activeFeatureName: featureNames[0],
    configuration: {
      options: {
        decisions: { ...baseline.decisions },
        extensions: { ...baseline.extensions },
      },
      featureConfigurations: {},
    },
    selection: { excluded: [], examples: [], starters: design.selection.starters ?? false }, selectionNotice: null,
    applications: structuredClone(design.applications), paths: { packages: design.paths.packages },
  };
}

/** Apply a repository recipe once, storing its expanded choices as ordinary editable configuration. */
export function createSeedDocumentFromPreset(id: string, current: SeedDocument): SeedDocument {
  const design = createSeedDesignFromPreset(id);
  const { architecture } = projectOwnerArchitecture("react-client", design.architecture);
  const featureNames = Object.keys(design.architecture.features);
  const recipe = getSeedPresets().find((preset) => id === preset.id || id === `${preset.id}@${preset.version}`);
  const extensions = { ...architecture.extensions };
  const featureConfigurations = Object.fromEntries(Object.entries(architecture.features).map(([name, feature]) => [name, {
    presets: { ...feature.presets },
    decisions: Object.fromEntries(Object.entries(feature.decisions).filter((entry): entry is [string, string] => entry[1] !== null)),
    ...(Object.keys(feature.extensions ?? {}).length ? { extensions: { ...feature.extensions } } : {}),
  }]));

  return {
    featureNames,
    activeFeatureName: featureNames[0],
    configuration: {
      options: {
        blueprint: architecture.blueprint,
        decisions: { ...architectureDecisionCatalog.blueprints[architecture.blueprint].decisions, ...Object.fromEntries(Object.entries(architecture.decisions).filter((entry): entry is [string, string] => entry[1] !== null)) },
        extensions: { ...architectureDecisionCatalog.blueprints[architecture.blueprint].extensions, ...extensions },
      },
      featureConfigurations,
    },
    selection: {
      starters: design.selection.starters !== false,
      ...(design.selection.storage?.length ? { storage: design.selection.storage.map((item) => ({ ...item })) } : {}),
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
  const extensions = { ...baseline.extensions, ...options.extensions };
  return {
    blueprint,
    decisions: Object.fromEntries(Object.entries(activeDecisions(options.decisions, extensions))
      .filter(([id, value]) => value !== baseline.decisions[id])),
    extensions: Object.fromEntries(Object.entries(architectureDecisionCatalog.extensions)
      .filter(([id]) => options.extensions[id] !== baseline.extensions[id])
      .map(([id]) => [id, options.extensions[id]])),
    features: Object.fromEntries(Object.entries(featureConfigurations)
      .map(([name, feature]) => [name, { ...feature, decisions: activeDecisions(feature.decisions, { ...extensions, ...feature.extensions }) }] as const)
      .filter(([, configuration]) => Object.keys(configuration.presets).length || Object.keys(configuration.decisions).length || Object.keys(configuration.extensions ?? {}).length)),
  };
}

/** Retain the last usable preview while an in-progress edit is invalid. */
export function projectSeedDesign(document: SeedDocument, previous?: SeedProjection): SeedProjection {
  try {
    const authored = createSeedDesign({
      architecture: { ...architectureFromConfiguration(document.configuration), ...(document.layers ? { layers: document.layers } : {}) },
      applications: document.applications, paths: document.paths,
      featureNames: document.featureNames.map((name) => name.trim()), selection: document.selection,
    });
    const project = createSeedProject(authored);
    const architecture = editorArchitecture(projectOwnerArchitecture("react-client", authored.architecture).architecture);
    return { design: { architecture, featureNames: Object.keys(authored.architecture.features), applications: authored.applications,
      paths: authored.paths, selection: authored.selection }, project, error: null };
  } catch (error) {
    if (!previous) throw error;
    return { ...previous, error: error instanceof Error ? error.message : "The seed design has an invalid selection." };
  }
}
