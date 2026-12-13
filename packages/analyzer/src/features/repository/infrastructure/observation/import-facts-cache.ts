import type { FactsOptions } from "#src/features/repository/infrastructure/observation/file-facts-cache.js";
import { createFileFactsCache, fileFactsCacheSchema } from "#src/features/repository/infrastructure/observation/file-facts-cache.js";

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


function validFact(fact: Partial<ImportFact>) {
  if (!fact || typeof fact !== "object" || Array.isArray(fact)) return false;
  if (Object.keys(fact).some((key) => !["specifier", "form", "kind", "line", "column", "inlineTypes", "globPatterns", "globMode", "globQuery", "forwarded", "importedNames", "unknown", "code"].includes(key))) return false;
  const glob = fact.form === "vite-glob";
  const dynamicLoad = fact.form === "dynamic-import" || fact.form === "require";
  const hasGlobMetadata = fact.globPatterns !== undefined || fact.globMode !== undefined || fact.globQuery !== undefined;
  return (fact.specifier === null || typeof fact.specifier === "string") &&
    (glob ? fact.kind === "value" && fact.importedNames === undefined && fact.inlineTypes === undefined &&
      (hasGlobMetadata
        ? Array.isArray(fact.globPatterns) && fact.globPatterns.length > 0 && fact.globPatterns.every((pattern) => typeof pattern === "string") &&
          ["module", "asset"].includes(fact.globMode ?? "") &&
          (fact.globMode === "module" ? fact.globQuery === null : typeof fact.globQuery === "string") && fact.unknown === undefined
        : typeof fact.unknown === "string")
      : !hasGlobMetadata && fact.importedNames !== undefined &&
        ["import", "re-export", "dynamic-import", "require"].includes(fact.form ?? "")) &&
    ["value", "type"].includes(fact.kind ?? "") && Number.isInteger(fact.line) && (fact.line ?? 0) > 0 &&
    Number.isInteger(fact.column) && (fact.column ?? 0) > 0 &&
    (fact.forwarded === undefined || Array.isArray(fact.forwarded) && fact.forwarded.every(binding =>
      binding && typeof binding.imported === "string" && typeof binding.exported === "string" &&
      (binding.line === undefined || Number.isInteger(binding.line) && binding.line > 0) &&
      (binding.column === undefined || Number.isInteger(binding.column) && binding.column > 0) &&
      (binding.except === undefined || Array.isArray(binding.except) && binding.except.every(name => typeof name === "string")))) &&
    (fact.importedNames === undefined || fact.importedNames === null ||
      Array.isArray(fact.importedNames) && fact.importedNames.every((name) => typeof name === "string")) &&
    (fact.inlineTypes === undefined || fact.inlineTypes === true && fact.kind === "type") &&
    (fact.unknown === undefined || typeof fact.unknown === "string") &&
    (fact.code === undefined || dynamicLoad && typeof fact.code === "string" && fact.code.length > 0);
}

/** Cache syntactically valid import facts, including recognized unknown candidates. */
export function createImportFactsCache(options: FactsOptions): ReturnType<typeof createFileFactsCache<ImportFact[]>> {
  return createFileFactsCache<ImportFact[]>({ ...options, kind: "import-syntax",
    validateFacts: (facts) => Array.isArray(facts) && facts.every(validFact) });
}

export const importFactsCacheSchema = fileFactsCacheSchema;
