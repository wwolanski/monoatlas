import type { SeedDocument, SeedEdit, SeedProjection } from "@web/features/seed-design/domain/seed-document.types.js";

import type { ArchitecturePolicyModel, ArchitectureDecisionRecord, ArchitectureSelections, ClientTestingOptions, DecisionReferenceArchitecture, RepositorySystemConfig, SeedProject } from "@monoatlas/analyzer/architecture";
import type { RenderRuleReference } from "@web/shared/ui/rule-reference.types.js";
import type { ReactNode } from "react";
export interface ConfigurationProps {
  preview?: (command: SeedEdit) => SeedProjection;
  selectedFeaturePath?: string;
  onSelectFeaturePath?: (path: string) => void;
  repositoryWorkspace?: boolean;
  repositorySaveStatus?: ReactNode;
  repositoryScopeControl?: ReactNode;
  repositoryTests?: ReactNode;
  transportEditor?: ReactNode;
  repositorySystem?: RepositorySystemConfig;
  repositoryApplicationId?: string;
  repositoryInvalid?: boolean;
  renderRuleReference?: RenderRuleReference;
  policyModel?: ArchitecturePolicyModel;
  previousProject?: SeedProject;
  policySelection?: { effectId: string; owner: string } | null;
  onPolicySelectionChange?: (selection: { effectId: string; owner: string } | null) => void;
  configurationTarget?: { decisionId: string; owner: string; revision: number; returnTo?: HTMLElement } | null;
 featureNames: string[]; featureName: string; setFeatureName: (name: string) => void; selectFeatureName: (name: string) => void; addFeature: (name: string) => void; removeFeature: (name: string) => void; options: ArchitectureSelections; reference: DecisionReferenceArchitecture; project: SeedProject; applications: SeedDocument["applications"]; paths: SeedDocument["paths"]; selection: SeedDocument["selection"]; selectionNotice?: string | null; clearSelectionNotice?: () => void; toggleExcluded: (nodeId: string, owner: string, excluded: boolean) => void; toggleExample: (id: string, owner: string, included: boolean) => void; setStartersIncluded: (included: boolean) => void; setFeatureStorageIncluded: (owner: string, included: boolean) => void; setApplicationIdentity: (id: string) => void; setApplicationRoot: (root: string) => void; setClientTesting: (key: keyof ClientTestingOptions, value: string) => void; setClientTestingEnabled: (enabled: boolean) => void; projectionError?: string | null; setRootEnabled: (root: "packages", enabled: boolean) => void; updateDecision: (id: string, value: string) => void; updateExtension: (id: string, enabled: boolean, owner?: string) => void; updatePreset: (module: string, preset: string | null, version?: number) => void; applySeedPreset: (id: string) => void; decisionRecord?: ArchitectureDecisionRecord[]; valid: boolean; reset: () => void; }
