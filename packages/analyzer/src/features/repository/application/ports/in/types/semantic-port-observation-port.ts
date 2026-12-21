/** Serializable compiler observations shared by source collectors and lint providers. */
export interface SemanticDeclaration {
  file: string;
  name: string;
  start: number;
  sourceDigest: string;
}

export interface SemanticTypeFact {
  id?: number;
  reference?: number;
  reason?: string;
  declarations?: SemanticDeclaration[];
  callable?: boolean;
  members?: Record<string, SemanticTypeFact>;
  parts?: SemanticTypeFact[];
  intersection?: boolean;
  index?: { key: "string" | "number" | "unsupported"; type: SemanticTypeFact }[];
  container?: string;
}

export interface SemanticPortTypes {
  files: Record<string, { sourceDigest: string; types: Record<string, SemanticTypeFact> }>;
  fingerprint: string;
}

export interface SemanticPortObservation {
  types: SemanticPortTypes;
  fingerprint: string;
  paths: string[];
  current(): boolean;
}
