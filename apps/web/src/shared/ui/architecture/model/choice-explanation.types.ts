import type { SemanticIdentity } from "@monoatlas/analyzer/architecture";

export interface ExplanationNode {
  label: string;
  values: readonly string[];
  location: string;
  identity?: SemanticIdentity;
  state?: "Requested" | "Selected";
}

export interface ChoiceRelationship {
  source: ExplanationNode;
  target: ExplanationNode;
  satisfied: boolean;
  actual: string;
  actualLabel?: string;
  action: string;
  conditions?: readonly ExplanationNode[];
}

export interface ChoiceExplanation {
  subject: ExplanationNode;
  description: string;
  relationships: ChoiceRelationship[];
  notes: string[];
  technical: readonly { code: string; message: string }[];
  guidanceTitle?: string;
}
