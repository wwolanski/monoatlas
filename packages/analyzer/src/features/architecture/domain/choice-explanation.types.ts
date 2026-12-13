import type { SemanticIdentity } from "#src/features/architecture/domain/model.types.js";

export interface ArchitectureExplanationNode {
  readonly label: string;
  readonly values: readonly string[];
  readonly location: string;
  readonly identity?: SemanticIdentity;
  readonly state?: "Requested" | "Selected";
}

export interface ArchitectureChoiceRelationship {
  readonly source: ArchitectureExplanationNode;
  readonly target: ArchitectureExplanationNode;
  readonly satisfied: boolean;
  readonly actual: string;
  readonly actualLabel?: string;
  readonly action: string;
  readonly conditions?: readonly ArchitectureExplanationNode[];
}

export interface ArchitectureChoiceExplanation {
  readonly subject: ArchitectureExplanationNode;
  readonly description: string;
  readonly relationships: readonly ArchitectureChoiceRelationship[];
  readonly notes: readonly string[];
  readonly technical: readonly { readonly code: string; readonly message: string }[];
  readonly guidanceTitle?: string;
}

export type ArchitectureChoiceRequest =
  | { readonly kind: "decision"; readonly id: string; readonly value: string }
  | { readonly kind: "preset"; readonly id: string; readonly value: string }
  | { readonly kind: "extension"; readonly id: string; readonly value: boolean };
