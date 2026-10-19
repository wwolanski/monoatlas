import { architectureDecisionCatalog, createReferenceArchitecture, setArchitectureExtension } from "@repoatlas/analyzer/architecture";
import { useMemo, useState } from "react";


import type { ReferenceNode } from "@web/features/structure/domain/reference-tree.types.js";
import type { ArchitectureChoices, ArchitectureDecision, ArchitectureFlow, ArchitectureModule, PolicyBinding } from "@web/features/structure/domain/structure.types.js";

interface ReferenceArchitecture {
  profile: string;
  version: number;
  architecture: Record<string, unknown>;
  nodes: ReferenceNode[];
  decisionRecord?: ArchitectureDecision[];
  extensionRecord?: Array<{ id: string; requested: boolean; enabled: boolean; blockedBy: string[] }>;
  moduleRecord?: ArchitectureModule[];
  policyBindings?: PolicyBinding[];
  flows?: ArchitectureFlow[];
}

interface DecisionCatalog {
  version: number;
  blueprints: Record<string, { decisions: Record<string, string>; extensions: Record<string, boolean>; policies: string[] }>;
  decisions: Record<string, { requires?: string }>;
  extensions: Record<string, { module: string; requires?: string[] }>;
}

interface StructureReferenceState {
  featureName: string;
  setFeatureName: (value: string) => void;
  options: ArchitectureChoices;
  valid: boolean;
  reference: ReferenceArchitecture;
  updateDecision: (id: string, value: string) => void;
  updateExtension: (id: string, enabled: boolean) => void;
  reset: () => void;
}

const catalog = architectureDecisionCatalog as DecisionCatalog;
const blueprint = "feature-layered";
const baseline = catalog.blueprints[blueprint];

export function useStructureReference(): StructureReferenceState {
  const [featureName, setFeatureName] = useState("orders");
  const [options, setOptions] = useState<ArchitectureChoices>(() => ({
    decisions: { ...baseline.decisions },
    extensions: { ...baseline.extensions },
  }));
  const valid = /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(featureName.trim());
  const reference = useMemo(() => createReferenceArchitecture({
    featureName: valid ? featureName.trim() : "orders",
    architecture: {
      profile: blueprint,
      version: catalog.version,
      blueprint,
      decisions: Object.fromEntries(Object.entries(catalog.decisions)
        .filter(([id, definition]) =>
          (!definition.requires || options.extensions[definition.requires]) && options.decisions[id] !== baseline.decisions[id],
        )
        .map(([id]) => [id, options.decisions[id]])),
      extensions: Object.fromEntries(Object.entries(catalog.extensions)
        .filter(([id]) => options.extensions[id] !== baseline.extensions[id])
        .map(([id]) => [id, options.extensions[id]])),
    },
  }) as ReferenceArchitecture, [featureName, options, valid]);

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
