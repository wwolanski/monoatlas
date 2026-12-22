/** Informational style observations, never diagnostics. */
export interface UiStyleObservation {
  kind: "stylesheet-importers" | "contract-candidate" | "repeated-declaration";
  path?: string;
  owner?: string;
  name?: string;
  contractKind?: "attribute" | "custom-property" | "container";
  importers?: string[];
  importEdges?: number;
  publicStyle?: boolean;
  selector?: string;
  property?: string;
  value?: string;
  line?: number;
  column?: number;
  firstLine?: number;
  firstColumn?: number;
  occurrences?: { file: string; line: number; column: number; operation: "read" | "write"; owner: string }[];
  coverage: "observed" | "unknown";
  unknown: string[];
}
export interface UiStyleEvidence {
  applicationId: string;
  ruleId: string;
  owner: string;
  paths: string[];
  coverage: "observed" | "unknown";
  unknown: string[];
}
