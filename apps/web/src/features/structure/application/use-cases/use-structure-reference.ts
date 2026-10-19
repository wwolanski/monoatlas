import {
  architectureDecisionCatalog,
  createReferenceArchitecture,
  setArchitectureExtension,
  type ArchitectureSelections,
  type DecisionReferenceArchitecture,
} from "@repoatlas/analyzer/architecture";
import { useMemo, useState } from "react";

import { architectureRequirementsEnabled } from "@web/features/structure/domain/architecture-requirements.js";

interface StructureReferenceState {
  featureName: string;
  setFeatureName: (value: string) => void;
  options: ArchitectureSelections;
  valid: boolean;
  reference: DecisionReferenceArchitecture;
  updateDecision: (id: string, value: string) => void;
  updateExtension: (id: string, enabled: boolean) => void;
  updatePreset: (module: string, preset: string | null, version?: number) => void;
  reset: () => void;
}

const catalog = architectureDecisionCatalog;
const blueprint = "feature-layered";
const baseline = catalog.blueprints[blueprint];

export function useStructureReference(): StructureReferenceState {
  const [featureName, setFeatureName] = useState("orders");
  const [presets, setPresets] = useState<Record<string, { preset: string; version: number }>>({});
  const [featureDecisions, setFeatureDecisions] = useState<Record<string, string>>({});
  const [options, setOptions] = useState<ArchitectureSelections>(() => ({
    decisions: { ...baseline.decisions },
    extensions: { ...baseline.extensions },
  }));
  const valid = /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(featureName.trim());
  const reference = useMemo(() => createReferenceArchitecture({
    featureName: valid ? featureName.trim() : "orders",
    architecture: {
      blueprint,
      decisions: Object.fromEntries(Object.entries(catalog.decisions)
        .filter(([id, definition]) =>
          architectureRequirementsEnabled(definition.requires, options.extensions) && options.decisions[id] !== baseline.decisions[id],
        )
        .map(([id]) => [id, options.decisions[id]])),
      extensions: Object.fromEntries(Object.entries(catalog.extensions)
        .filter(([id]) => options.extensions[id] !== baseline.extensions[id])
        .map(([id]) => [id, options.extensions[id]])),
      features: Object.keys(presets).length || Object.keys(featureDecisions).length ? { [valid ? featureName.trim() : "orders"]: { presets, decisions: featureDecisions } } : {},
    },
  }), [featureName, options, presets, featureDecisions, valid]);

  const updateDecision = (id: string, value: string) => {
    const definition = catalog.decisions[id];
    if (definition?.scope === "feature" && (presets[definition.module] || Object.hasOwn(featureDecisions, id))) {
      setFeatureDecisions((previous) => ({ ...previous, [id]: value }));
      return;
    }
    setOptions((previous) => ({ ...previous, decisions: { ...previous.decisions, [id]: value } }));
  };
  const updateExtension = (id: string, enabled: boolean) => setOptions((previous) => setArchitectureExtension(previous, id, enabled));
  const updatePreset = (module: string, preset: string | null, version = 1) => {
    if (preset === null) {
      const ownedDecisionIds = new Set(Object.values(catalog.presets[module]?.options ?? {}).flatMap((option) => Object.keys(option.decisions)));
      setFeatureDecisions((local) => Object.fromEntries(Object.entries(local).filter(([id]) => !ownedDecisionIds.has(id))));
    }
    setPresets((previous) => {
      const next = { ...previous };
      if (preset === null) delete next[module];
      else next[module] = { preset, version };
      return next;
    });
  };
  const reset = () => {
    setOptions({ decisions: { ...baseline.decisions }, extensions: { ...baseline.extensions } });
    setPresets({});
    setFeatureDecisions({});
    setFeatureName("orders");
  };

  return { featureName, setFeatureName, options, valid, reference, updateDecision, updateExtension, updatePreset, reset };
}
