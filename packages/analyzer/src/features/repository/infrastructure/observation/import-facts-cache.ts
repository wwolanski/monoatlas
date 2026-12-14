import { createFileFactsCache } from "#src/features/repository/infrastructure/observation/file-facts-cache.js";
import type { FactsOptions } from "#src/features/repository/infrastructure/observation/file-facts-cache.types.js";
import type { ImportFact, SyntaxFacts } from "#src/features/repository/infrastructure/observation/import-facts-cache.types.js";

function validFact(fact: Partial<ImportFact>) {
  if (!fact || typeof fact !== "object" || Array.isArray(fact)) return false;
  if (Object.keys(fact).some((key) => !["specifier", "form", "kind", "line", "column", "inlineTypes", "globPatterns", "globMode", "globQuery", "surface", "forwarded", "importedNames", "unknown", "code"].includes(key))) return false;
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
    (fact.surface === undefined || Array.isArray(fact.surface) && fact.surface.every(binding =>
      binding && typeof binding.exported === "string" && typeof binding.imported === "string" &&
      Number.isInteger(binding.line) && binding.line > 0 && Number.isInteger(binding.column) && binding.column > 0 &&
      ["delegate", "property", "instance", "factory", "argument", "signature", "operation", "dynamic"].includes(binding.relation) &&
      (binding.call === undefined || Number.isInteger(binding.call) && binding.call >= 0) &&
      (binding.parameter === undefined || Number.isInteger(binding.parameter) && binding.parameter >= 0) &&
      (binding.member === undefined || typeof binding.member === "string"))) &&
    (fact.importedNames === undefined || fact.importedNames === null ||
      Array.isArray(fact.importedNames) && fact.importedNames.every((name) => typeof name === "string")) &&
    (fact.inlineTypes === undefined || fact.inlineTypes === true && fact.kind === "type") &&
    (fact.unknown === undefined || typeof fact.unknown === "string") &&
    (fact.code === undefined || dynamicLoad && typeof fact.code === "string" && fact.code.length > 0);
}

function validSyntaxFacts(facts: unknown): facts is SyntaxFacts {
  if (!facts || typeof facts !== "object" || Array.isArray(facts)) return false;
  const record = facts as Partial<SyntaxFacts>;
  if (Object.keys(record).some(key => key !== "imports" && key !== "declarations")) return false;
  return Array.isArray(record.imports) && record.imports.every(validFact) &&
    Array.isArray(record.declarations) && record.declarations.every(item => item && typeof item.exported === "string" &&
      Number.isInteger(item.line) && item.line > 0 &&
      (item.parameter === undefined || Number.isInteger(item.parameter) && item.parameter >= 0) &&
      (item.creates === undefined || typeof item.creates === "boolean"));
}

/** Cache syntactically valid import facts, including recognized unknown candidates. */
export function createImportFactsCache(options: FactsOptions): ReturnType<typeof createFileFactsCache<SyntaxFacts>> {
  return createFileFactsCache<SyntaxFacts>({ ...options, kind: "import-syntax",
    validateFacts: validSyntaxFacts });
}
