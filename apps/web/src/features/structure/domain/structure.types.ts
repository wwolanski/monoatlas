export interface ArchitectureChoices {
  decisions: Record<string, string>;
  extensions: Record<string, boolean>;
}

export interface SemanticIdentity {
  icon: string;
  color: string;
}

export interface DecisionOption {
  label: string;
  description: string;
  identity: SemanticIdentity;
  affects?: string[];
}

export interface ArchitectureDecision {
  id: string;
  value: string;
  scope: string;
  owner: string;
  source: string;
  active: boolean;
  module: string;
  affectedModules: string[];
}

export interface ArchitectureModule {
  id: string;
  label: string;
  identity: SemanticIdentity;
  enabled: boolean;
  decisions: string[];
  affectedBy: string[];
  requires: string[];
}

interface PolicyCheck {
  kind: "structure" | "imports" | "review";
  rules: string[];
  description: string;
}

export interface PolicyBinding {
  id: string;
  label: string;
  description: string;
  modules: string[];
  checks: PolicyCheck[];
}

export interface ArchitectureFlow {
  id: string;
  from: string;
  via?: string;
  to: string;
  kind: "dependency" | "event";
  description: string;
}
