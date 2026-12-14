export interface ImportFact {
  specifier: string | null;
  form: "import" | "re-export" | "dynamic-import" | "require" | "vite-glob";
  kind: "value" | "type";
  line: number; column: number;
  inlineTypes?: boolean;
  globPatterns?: string[];
  globMode?: "module" | "asset";
  globQuery?: string | null;
  surface?: SurfaceBinding[];
  forwarded?: { imported: string; exported: string; line?: number; column?: number; except?: string[] }[];
  importedNames?: string[] | null;
  unknown?: string;
  code?: string;
}

export interface FactorySummary {
  exported: string;
  line: number;
  parameter?: number;
  creates?: boolean;
}

export interface SurfaceBinding {
  exported: string;
  imported: string;
  line: number;
  column: number;
  relation: "delegate" | "property" | "instance" | "factory" | "argument" | "signature" | "operation" | "dynamic";
  call?: number;
  parameter?: number;
  member?: string;
}

export interface SyntaxFacts { imports: ImportFact[]; declarations: FactorySummary[] }
