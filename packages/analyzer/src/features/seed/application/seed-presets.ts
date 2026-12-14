import { seedPresetCatalog } from "#src/features/architecture/catalogs.js";
import type { ArchitectureInput, SeedDesign, SeedDesignOptions, SeedPresetMetadata, SeedSelection } from "#src/features/architecture/index.js";

interface SeedPresetOperations {
  createSeedDesign(this: void, options: SeedDesignOptions): SeedDesign;
}

type JsonRecord = Record<string, unknown>;
type ArchitectureOverride = SeedDesignOptions["architecture"];

type SeedPresetRecipe = (typeof seedPresetCatalog.presets)[number];
const presets: readonly SeedPresetRecipe[] = seedPresetCatalog.presets;
const lexical = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0;

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function record(value: unknown): JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as JsonRecord
    : {};
}

function stringRecord(value: unknown): Record<string, string> {
  return Object.fromEntries(Object.entries(record(value)).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

function booleanRecord(value: unknown): Record<string, boolean> {
  return Object.fromEntries(Object.entries(record(value)).filter((entry): entry is [string, boolean] => typeof entry[1] === "boolean"));
}

function recipeArchitecture(recipe: SeedPresetRecipe): ArchitectureInput {
  const { feature, ...repository } = recipe.architecture;
  return {
    version: 2,
    blueprint: repository.blueprint,
    decisions: stringRecord(repository.decisions),
    extensions: booleanRecord(repository.extensions),
    features: Object.fromEntries(recipe.featureNames.map((name) => [name, {
      extensions: booleanRecord(feature.extensions),
      decisions: stringRecord(feature.decisions),
    }])),
  };
}

function mergeArchitecture(base: ArchitectureInput, override: ArchitectureOverride | undefined): ArchitectureOverride {
  if (override === undefined) return base;
  if (!override || typeof override !== "object" || Array.isArray(override)) {
    throw new TypeError("seed preset architecture override must be a mapping.");
  }

  const baseRecord = record(base);
  const overrideRecord = record(override);
  const baseFeatures = record(baseRecord.features);
  const features: JsonRecord = { ...baseFeatures };
  for (const [name, rawFeature] of Object.entries(record(overrideRecord.features))) {
    const current = record(features[name]);
    const feature = record(rawFeature);
    const presets = { ...record(current.presets), ...record(feature.presets) };
    const merged: JsonRecord = {
      ...current,
      ...feature,
      decisions: { ...record(current.decisions), ...record(feature.decisions) },
      extensions: { ...record(current.extensions), ...record(feature.extensions) },
      presets,
    };
    if (!Object.keys(presets).length) delete merged.presets;
    features[name] = merged;
  }

  return {
    ...base,
    ...override,
    layers: { ...record(baseRecord.layers), ...record(overrideRecord.layers) },
    decisions: { ...record(baseRecord.decisions), ...record(overrideRecord.decisions) },
    extensions: { ...record(baseRecord.extensions), ...record(overrideRecord.extensions) },
    features,
  } as ArchitectureOverride;
}

function resolvePresetId(value: string): SeedPresetRecipe {
  if (typeof value !== "string" || !value) throw new TypeError("A seed preset ID is required.");
  const match = /^([^@]+)(?:@(\d+))?$/.exec(value);
  if (!match) throw new TypeError("Seed preset must be ID or ID@VERSION.");
  const recipe = presets.find(({ id }) => id === match[1]);
  if (!recipe) throw new TypeError(`Unknown seed preset "${match[1]}". Use getSeedPresets() to list supported presets.`);
  if (match[2] !== undefined && Number(match[2]) !== recipe.version) {
    throw new TypeError(`Seed preset "${recipe.id}" supports version ${recipe.version}, not ${match[2]}.`);
  }
  return recipe;
}

/** Return versioned recipe metadata, including each recipe's initial selections. */
export function getSeedPresets(): SeedPresetMetadata[] {
  return presets.map((recipe) => ({
    id: recipe.id,
    version: recipe.version,
    label: recipe.label,
    description: recipe.description,
    featureNames: clone(recipe.featureNames),
    architecture: recipeArchitecture(recipe),
    selection: {
      starters: true,
      excluded: [],
      examples: recipe.examples.map((id) => ({ id, owner: recipe.featureNames[0] })).sort((left, right) => lexical(left.id, right.id)),
    } satisfies Partial<SeedSelection>,
  }));
}

/** Expand a versioned recipe once into the ordinary, portable seed-design contract. */
export function createSeedDesignFromPreset(
  id: string,
  overrides: SeedDesignOptions = {},
  { createSeedDesign }: SeedPresetOperations,
): SeedDesign {
  const recipe = resolvePresetId(id);
  if (!overrides || typeof overrides !== "object" || Array.isArray(overrides)) {
    throw new TypeError("seed preset overrides must be a mapping.");
  }
  const allowed: readonly (keyof SeedDesignOptions)[] = ["architecture", "applications", "paths", "featureNames", "selection", "runtime"];
  for (const key of Object.keys(overrides)) {
    if (!allowed.includes(key as keyof SeedDesignOptions)) throw new TypeError(`seed preset overrides has unknown field "${key}".`);
  }
  const featureNames = overrides.featureNames === undefined ? clone(recipe.featureNames) : clone(overrides.featureNames);
  const baseSelection: SeedSelection = {
    starters: true,
    excluded: [],
    examples: recipe.examples.map((example) => ({ id: example, owner: recipe.featureNames[0] })),
  };
  const selection = overrides.selection === undefined
    ? baseSelection
    : { ...baseSelection, ...overrides.selection };
  return createSeedDesign({
    ...overrides,
    architecture: mergeArchitecture(recipeArchitecture(recipe), overrides.architecture),
    featureNames,
    selection,
  });
}
