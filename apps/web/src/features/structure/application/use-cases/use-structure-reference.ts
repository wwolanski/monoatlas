import {
  architectureDecisionCatalog,
  createSeedDesign,
  createSeedProject,
  type ArchitectureSelections,
  type SeedRuntime,
  type SeedDesign,
  type SeedProject,
} from "@repoatlas/analyzer/architecture";
import { useMemo, useRef, useState } from "react";

import { architectureRequirementsEnabled } from "@web/features/structure/domain/architecture-requirements.js";
import { setStructureExtension } from "@web/features/structure/domain/structure-configuration.js";
import type { StructureConfiguration } from "@web/features/structure/domain/structure-configuration.types.js";

type FeatureConfiguration = StructureConfiguration["featureConfigurations"][string];
interface SeedSelection { excluded: Array<{ nodeId: string; owner: string }>; examples: Array<{ id: string; owner: string }>; }
interface StructureReferenceState {
  featureNames: string[];
  activeFeatureName: string;
  setActiveFeatureName: (name: string) => void;
  addFeature: (name: string) => void;
  removeFeature: (name: string) => void;
  renameFeature: (oldName: string, newName: string) => void;
  options: ArchitectureSelections;
  valid: boolean;
  design: SeedDesign;
  project: SeedProject;
  projectionError: string | null;
  featureConfiguration: FeatureConfiguration;
  selection: SeedSelection;
  rootPaths: { packages: string | null; tests: string | null };
  runtime: SeedRuntime;
  setRuntime: (runtime: SeedRuntime) => void;
  updateDecision: (id: string, value: string) => void;
  updateExtension: (id: string, enabled: boolean) => void;
  updatePreset: (module: string, preset: string | null, version?: number) => void;
  toggleExcluded: (nodeId: string, owner: string, excluded: boolean) => void;
  toggleExample: (id: string, owner: string, included: boolean) => void;
  setRootEnabled: (root: "packages" | "tests", enabled: boolean) => void;
  reset: () => void;
}

const catalog = architectureDecisionCatalog;
const blueprint = "feature-layered";
const baseline = catalog.blueprints[blueprint];
const reservedFeatureNames = new Set(["__proto__", "constructor", "prototype", "repository"]);
const validFeatureName = (name: string): boolean => /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(name.trim()) && !reservedFeatureNames.has(name.trim());
const emptyFeatureConfiguration = (): FeatureConfiguration => ({ presets: {}, decisions: {} });
const getFeatureConfiguration = (configurations: StructureConfiguration["featureConfigurations"], name: string): FeatureConfiguration => Object.hasOwn(configurations, name)
  ? configurations[name]
  : emptyFeatureConfiguration();

export function useStructureReference(): StructureReferenceState {
  const [featureNames, setFeatureNames] = useState(["orders"]);
  const [activeFeatureName, setActiveFeatureName] = useState("orders");
  const [selection, setSelection] = useState<SeedSelection>({ excluded: [], examples: [] });
  const [runtime, setRuntime] = useState<SeedRuntime>(null);
  const [{ options, featureConfigurations }, setConfiguration] = useState<StructureConfiguration>(() => ({
    options: { decisions: { ...baseline.decisions }, extensions: { ...baseline.extensions } },
    featureConfigurations: {},
  }));
  const valid = featureNames.length > 0 && featureNames.every(validFeatureName) && new Set(featureNames.map((name) => name.trim())).size === featureNames.length;
  const activeConfiguration = getFeatureConfiguration(featureConfigurations, activeFeatureName);
  const architecture = useMemo(() => ({
    blueprint,
    decisions: Object.fromEntries(Object.entries(catalog.decisions)
      .filter(([id, definition]) => architectureRequirementsEnabled(definition.requires, options.extensions) && options.decisions[id] !== baseline.decisions[id])
      .map(([id]) => [id, options.decisions[id]])),
    extensions: Object.fromEntries(Object.entries(catalog.extensions)
      .filter(([id]) => options.extensions[id] !== baseline.extensions[id])
      .map(([id]) => [id, options.extensions[id]])),
    features: Object.fromEntries(Object.entries(featureConfigurations).filter(([, config]) => Object.keys(config.presets).length || Object.keys(config.decisions).length)
      .map(([name, config]) => [name, config])),
  }), [options, featureConfigurations]);
  const setActiveFeature = (name: string): void => setActiveFeatureName(name);
  const addFeature = (rawName: string): void => {
    const name = rawName.trim();
    if (!validFeatureName(name) || featureNames.includes(name)) return;
    setFeatureNames((previous) => [...previous, name]);
    setActiveFeatureName(name);
  };
  const removeFeature = (name: string): void => {
    if (featureNames.length <= 1) return;
    setFeatureNames((previous) => previous.filter((item) => item !== name));
    setConfiguration((previous) => ({ ...previous, featureConfigurations: Object.fromEntries(Object.entries(previous.featureConfigurations).filter(([owner]) => owner !== name)) }));
    setSelection((previous) => ({ excluded: previous.excluded.filter((item) => item.owner !== name), examples: previous.examples.filter((item) => item.owner !== name) }));
    if (activeFeatureName === name) setActiveFeatureName(featureNames.find((item) => item !== name) ?? "orders");
  };
  const renameFeature = (oldName: string, rawName: string): void => {
    const newName = rawName.trim();
    if (newName === oldName) return;
    setFeatureNames((previous) => previous.map((item) => item === oldName ? newName : item));
    setConfiguration((previous) => {
      const featureConfigurations = Object.fromEntries(Object.entries(previous.featureConfigurations).filter(([owner]) => owner !== oldName));
      if (Object.hasOwn(previous.featureConfigurations, oldName)) {
        return { ...previous, featureConfigurations: { ...featureConfigurations, [newName]: previous.featureConfigurations[oldName] } };
      }
      return { ...previous, featureConfigurations };
    });
    setSelection((previous) => ({ excluded: previous.excluded.map((item) => item.owner === oldName ? { ...item, owner: newName } : item), examples: previous.examples.map((item) => item.owner === oldName ? { ...item, owner: newName } : item) }));
    if (activeFeatureName === oldName) setActiveFeatureName(newName);
  };
  const updateFeatureConfiguration = (update: (current: FeatureConfiguration) => FeatureConfiguration): void => setConfiguration((previous) => ({
    ...previous,
    featureConfigurations: {
      ...previous.featureConfigurations,
      [activeFeatureName]: update(getFeatureConfiguration(previous.featureConfigurations, activeFeatureName)),
    },
  }));
  const updateDecision = (id: string, value: string): void => {
    const definition = catalog.decisions[id];
    if (definition?.scope === "feature") {
      updateFeatureConfiguration((configuration) => ({ ...configuration, decisions: { ...configuration.decisions, [id]: value } }));
      return;
    }
    setConfiguration((previous) => ({ ...previous, options: { ...previous.options, decisions: { ...previous.options.decisions, [id]: value } } }));
  };
  const updateExtension = (id: string, enabled: boolean): void => setConfiguration((previous) => setStructureExtension(previous, id, enabled));
  const updatePreset = (module: string, preset: string | null, version = 1): void => {
    const presetDecisionIds = new Set(Object.values(catalog.presets[module]?.options ?? {}).flatMap((option) => Object.keys(option.decisions)));
    updateFeatureConfiguration((current) => {
      const presets = { ...current.presets };
      const decisions = { ...current.decisions };
      if (preset === null) delete presets[module];
      else presets[module] = { preset, version };
      for (const id of presetDecisionIds) delete decisions[id];
      return { presets, decisions };
    });
  };
  const toggleExcluded = (nodeId: string, owner: string, excluded: boolean): void => setSelection((previous) => {
    const key = (item: { nodeId: string; owner: string }): boolean => item.nodeId === nodeId && item.owner === owner;
    return { ...previous, excluded: excluded ? [...previous.excluded.filter((item) => !key(item)), { nodeId, owner }] : previous.excluded.filter((item) => !key(item)) };
  });
  const toggleExample = (id: string, owner: string, included: boolean): void => setSelection((previous) => {
    const key = (item: { id: string; owner: string }): boolean => item.id === id && item.owner === owner;
    return { ...previous, examples: included ? [...previous.examples.filter((item) => !key(item)), { id, owner }] : previous.examples.filter((item) => !key(item)) };
  });
  const [rootPaths, setRootPaths] = useState<{ packages: string | null; tests: string | null }>({ packages: null, tests: null });
  function setRootState(root: "packages" | "tests", enabled: boolean): void {
    setRootPaths((previous) => ({ ...previous, [root]: enabled ? root : null }));
  }
  const setRootEnabled = (root: "packages" | "tests", enabled: boolean): void => setRootState(root, enabled);
  const paths = useMemo(() => ({ packages: rootPaths.packages, tests: rootPaths.tests }), [rootPaths.packages, rootPaths.tests]);
  const projectionResult = useMemo(() => {
    try {
      const design = createSeedDesign({ architecture, paths, featureNames: featureNames.map((name) => name.trim()), selection, runtime });
      return { design, project: createSeedProject(design), error: null };
    } catch (error) {
      return { design: null, project: null, error: error instanceof Error ? error.message : "The seed design has an invalid selection." };
    }
  }, [architecture, paths, featureNames, selection, runtime]);
  const lastValidProjection = useRef<{ design: SeedDesign; project: SeedProject } | null>(null);
  if (projectionResult.design && projectionResult.project) lastValidProjection.current = projectionResult;
  const design = projectionResult.design ?? lastValidProjection.current?.design;
  const project = projectionResult.project ?? lastValidProjection.current?.project;
  const reset = (): void => {
    setConfiguration({ options: { decisions: { ...baseline.decisions }, extensions: { ...baseline.extensions } }, featureConfigurations: {} });
    setFeatureNames(["orders"]); setActiveFeatureName("orders"); setSelection({ excluded: [], examples: [] }); setRootPaths({ packages: null, tests: null }); setRuntime(null);
  };
  if (!design || !project) throw new Error("Unable to create the initial seed projection.");
  return { featureNames, activeFeatureName, setActiveFeatureName: setActiveFeature, addFeature, removeFeature, renameFeature, options, valid, design, project, projectionError: projectionResult.error, featureConfiguration: activeConfiguration, selection, rootPaths, runtime, setRuntime, updateDecision, updateExtension, updatePreset, toggleExcluded, toggleExample, setRootEnabled, reset };
}
