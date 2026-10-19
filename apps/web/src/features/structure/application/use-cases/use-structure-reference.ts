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
  reset: () => void;
}

const catalog = architectureDecisionCatalog;
const blueprint = "feature-layered";
const baseline = catalog.blueprints[blueprint];

export function useStructureReference(): StructureReferenceState {
  const [featureName, setFeatureName] = useState("orders");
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
    },
  }), [featureName, options, valid]);

  const updateDecision = (id: string, value: string) => setOptions((previous) => ({
    ...previous,
    decisions: { ...previous.decisions, [id]: value },
  }));
  const updateExtension = (id: string, enabled: boolean) => setOptions((previous) => setArchitectureExtension(previous, id, enabled));
  const reset = () => {
    setOptions({ decisions: { ...baseline.decisions }, extensions: { ...baseline.extensions } });
    setFeatureName("orders");
  };

  return { featureName, setFeatureName, options, valid, reference, updateDecision, updateExtension, reset };
}
