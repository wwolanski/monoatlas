import { catalog } from "#src/features/architecture/domain/catalog-data.js";
import type {
  ArchitecturePresetRecord, ArchitecturePresetSelection, ArchitectureFeatureSelections, NormalizedArchitecture,
} from "#src/features/architecture/domain/model.types.js";
import { extensionRequirements } from "#src/features/architecture/domain/validate-catalog.js";

/** Validate the feature-local, versioned references; values live only in the catalog. */
export function normalizeArchitecturePresets(value: unknown, field: string): Record<string, ArchitecturePresetSelection> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`${field} must be a mapping`);
  const result: Record<string, ArchitecturePresetSelection> = {};
  for (const [module, selection] of Object.entries(value as Record<string, Partial<ArchitecturePresetSelection>>)) {
    if (!Object.hasOwn(catalog.presets, module)) throw new TypeError(`${field} has unknown preset owner "${module}"`);
    const definition = catalog.presets[module];
    if (!selection || typeof selection !== "object" || Array.isArray(selection)) throw new TypeError(`${field}.${module} must be a mapping`);
    for (const key of Object.keys(selection)) {
      if (!["preset", "version"].includes(key)) throw new TypeError(`${field}.${module} has unknown key "${key}"`);
    }
    if (selection.version !== definition.version) throw new TypeError(`${field}.${module}.version must be ${definition.version}; preset semantics are versioned and are not migrated automatically`);
    if (typeof selection.preset !== "string" || !Object.hasOwn(definition.options, selection.preset)) {
      throw new TypeError(`${field}.${module}.preset must be one of: ${Object.keys(definition.options).join(", ")}`);
    }
    result[module] = { preset: selection.preset, version: selection.version };
  }
  return result;
}

/** Expand local profiles after inheritance, without enabling any responsibility. */
export function resolveArchitecturePresets(
  architecture: Pick<NormalizedArchitecture, "blueprint"> & { features: Readonly<Record<string, ArchitectureFeatureSelections>> }, featureName: string | undefined, enabled: Record<string, boolean>,
): { presetRecord: ArchitecturePresetRecord[]; presetDecisions: Map<string, ArchitecturePresetSelection & { module: string; value: string; }>; } {
  const feature: ArchitectureFeatureSelections = featureName === undefined ? {} : architecture.features[featureName] ?? {};
  const presetRecord: ArchitecturePresetRecord[] = [];
  const presetDecisions = new Map<string, ArchitecturePresetSelection & { module: string; value: string }>();
  for (const [module, definition] of Object.entries(catalog.presets)) {
    const selection = feature.presets?.[module];
    if (!selection || featureName === undefined) continue;
    const required = extensionRequirements(definition);
    const missing = required.filter((id) => !enabled[id]);
    if (missing.length) throw new TypeError(`architecture.features.${featureName}.presets.${module} requires enabled extension ${missing.map((id) => `"${id}"`).join(", ")} in that scope`);
    const decisions = { ...definition.options[selection.preset].decisions };
    const deviations: ArchitecturePresetRecord["deviations"][number][] = [];
    for (const [id, value] of Object.entries(decisions)) {
      if (!catalog.blueprints[architecture.blueprint].featureOverrides.includes(id)) throw new TypeError(`Blueprint ${architecture.blueprint} does not allow preset overrides of decision ${id}`);
      presetDecisions.set(id, { module, ...selection, value });
      if (feature.decisions && Object.hasOwn(feature.decisions, id) && feature.decisions[id] !== value) {
        deviations.push({ id, presetValue: value, value: feature.decisions[id], source: "feature" });
      }
    }
    presetRecord.push({ module, ...selection, scope: "feature", owner: featureName, source: "feature",
      decisions, status: deviations.length ? "modified" : "exact", deviations });
  }
  return { presetRecord, presetDecisions };
}
