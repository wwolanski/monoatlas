export interface ImportFact {
  specifier: string | null;
  form: "import" | "re-export" | "dynamic-import" | "require" | "vite-glob";
  kind: "value" | "type";
  line: number; column: number;
  inlineTypes?: boolean;
  globPatterns?: string[];
  globMode?: "module" | "asset";
  globQuery?: string | null;
  forwarded?: { imported: string; exported: string; line?: number; column?: number; except?: string[] }[];
  importedNames?: string[] | null;
  unknown?: string;
  code?: string;
}
