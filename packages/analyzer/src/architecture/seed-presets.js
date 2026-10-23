import catalog from "#src/architecture/seed-preset-catalog.json" with { type: "json" };
import { createSeedDesign } from "#src/architecture/seed-project.js";

const lexical = (left, right) => left < right ? -1 : left > right ? 1 : 0;
const clone = (value) => JSON.parse(JSON.stringify(value));

function recipeArchitecture(recipe) {
  const { feature, ...repository } = recipe.architecture;
  return {
    version: 2,
    blueprint: repository.blueprint,
    decisions: clone(repository.decisions),
    extensions: clone(repository.extensions),
    features: Object.fromEntries(recipe.featureNames.map((name) => [name, {
      extensions: clone(feature.extensions),
      decisions: clone(feature.decisions),
    }])),
  };
}

function mergeArchitecture(base, override) {
  if (override === undefined) return base;
  if (!override || typeof override !== "object" || Array.isArray(override)) {
    throw new TypeError("seed preset architecture override must be a mapping.");
  }
  const result = {
    ...base,
    ...override,
    layers: { ...base.layers, ...override.layers },
    decisions: { ...base.decisions, ...override.decisions },
    extensions: { ...base.extensions, ...override.extensions },
    features: { ...base.features },
  };
  for (const [name, feature] of Object.entries(override.features ?? {})) {
    const current = result.features[name] ?? {};
    result.features[name] = {
      ...current,
      ...feature,
      decisions: { ...current.decisions, ...feature.decisions },
      extensions: { ...current.extensions, ...feature.extensions },
      presets: { ...current.presets, ...feature.presets },
    };
    if (!Object.keys(result.features[name].presets).length) delete result.features[name].presets;
  }
  return result;
}

function resolvePresetId(value) {
  if (typeof value !== "string" || !value) throw new TypeError("A seed preset ID is required.");
  const match = /^([^@]+)(?:@(\d+))?$/.exec(value);
  if (!match) throw new TypeError("Seed preset must be ID or ID@VERSION.");
  const recipe = catalog.presets.find(({ id }) => id === match[1]);
  if (!recipe) throw new TypeError(`Unknown seed preset "${match[1]}". Use getSeedPresets() to list supported presets.`);
  if (match[2] !== undefined && Number(match[2]) !== recipe.version) {
    throw new TypeError(`Seed preset "${recipe.id}" supports version ${recipe.version}, not ${match[2]}.`);
  }
  return recipe;
}

/** Return versioned recipe metadata, including each recipe's initial selections. */
export function getSeedPresets() {
  return catalog.presets.map((recipe) => ({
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
    },
  }));
}

/** Expand a versioned recipe once into the ordinary, portable seed-design contract. */
export function createSeedDesignFromPreset(id, overrides = {}) {
  const recipe = resolvePresetId(id);
  if (!overrides || typeof overrides !== "object" || Array.isArray(overrides)) {
    throw new TypeError("seed preset overrides must be a mapping.");
  }
  const allowed = ["architecture", "applications", "paths", "featureNames", "selection", "runtime"];
  for (const key of Object.keys(overrides)) {
    if (!allowed.includes(key)) throw new TypeError(`seed preset overrides has unknown field "${key}".`);
  }
  const featureNames = overrides.featureNames === undefined ? clone(recipe.featureNames) : clone(overrides.featureNames);
  const baseSelection = {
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
