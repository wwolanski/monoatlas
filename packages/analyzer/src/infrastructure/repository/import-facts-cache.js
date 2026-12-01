import { createFileFactsCache, fileFactsCacheSchema } from "#src/infrastructure/repository/file-facts-cache.js";

function validFact(fact) {
  if (!fact || typeof fact !== "object" || Array.isArray(fact)) return false;
  if (Object.keys(fact).some((key) => !["specifier", "form", "kind", "line", "column", "inlineTypes", "globPatterns", "unknown", "code"].includes(key))) return false;
  const glob = fact.form === "vite-glob";
  const dynamicLoad = fact.form === "dynamic-import" || fact.form === "require";
  return (fact.specifier === null || typeof fact.specifier === "string") &&
    (glob ? fact.kind === "value" && Array.isArray(fact.globPatterns) && fact.globPatterns.length > 0 &&
      fact.globPatterns.every((pattern) => typeof pattern === "string")
      : fact.globPatterns === undefined && ["import", "re-export", "dynamic-import", "require"].includes(fact.form)) &&
    ["value", "type"].includes(fact.kind) && Number.isInteger(fact.line) && fact.line > 0 &&
    Number.isInteger(fact.column) && fact.column > 0 &&
    (fact.inlineTypes === undefined || typeof fact.inlineTypes === "boolean") &&
    (fact.unknown === undefined || typeof fact.unknown === "string") &&
    (fact.code === undefined || dynamicLoad && typeof fact.code === "string" && fact.code.length > 0);
}

/** Cache syntactically valid import facts, including recognized unknown candidates. */
export function createImportFactsCache(options) {
  return createFileFactsCache({ ...options, kind: "import-syntax",
    validateFacts: (facts) => Array.isArray(facts) && facts.every(validFact) });
}

export const importFactsCacheSchema = fileFactsCacheSchema;
