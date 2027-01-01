import { createFileFactsCache } from "#src/features/repository/infrastructure/observation/file-facts-cache.js";
import type { FactsOptions } from "#src/features/repository/infrastructure/observation/file-facts-cache.types.js";
import type { ImportFact, SyntaxFacts } from "#src/features/repository/infrastructure/observation/import-facts-cache.types.js";

const factKeys = new Set(["specifier", "form", "kind", "line", "column", "inlineTypes", "globPatterns", "globMode", "globQuery", "surface", "forwarded", "importedNames", "unknown", "code"]);
const relationKinds = new Set(["delegate", "property", "instance", "factory", "argument", "signature", "operation", "dynamic"]);
const importForms = new Set(["import", "re-export", "dynamic-import", "require"]);
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const positiveInteger = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value > 0;
const nonnegativeInteger = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;
const validPosition = (line: unknown, column: unknown): boolean => positiveInteger(line) && positiveInteger(column);
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item: unknown) => typeof item === "string");

function validForwarded(value: unknown): value is NonNullable<ImportFact["forwarded"]> {
  return Array.isArray(value) && value.every((binding: unknown) => isRecord(binding) && typeof binding.imported === "string" && typeof binding.exported === "string" &&
    (binding.line === undefined || positiveInteger(binding.line)) &&
    (binding.column === undefined || positiveInteger(binding.column)) &&
    (binding.except === undefined || strings(binding.except)));
}

function validSurface(value: unknown): value is NonNullable<ImportFact["surface"]> {
  return Array.isArray(value) && value.every((binding: unknown) => isRecord(binding) && typeof binding.exported === "string" && typeof binding.imported === "string" &&
    validPosition(binding.line, binding.column) && typeof binding.relation === "string" && relationKinds.has(binding.relation) &&
    (binding.call === undefined || nonnegativeInteger(binding.call)) &&
    (binding.parameter === undefined || nonnegativeInteger(binding.parameter)) &&
    (binding.member === undefined || typeof binding.member === "string"));
}

function validGlob(fact: Record<string, unknown>, hasMetadata: boolean): boolean {
  if (fact.kind !== "value" || fact.importedNames !== undefined || fact.inlineTypes !== undefined) return false;
  return hasMetadata
    ? strings(fact.globPatterns) && fact.globPatterns.length > 0 &&
      (fact.globMode === "module" || fact.globMode === "asset") &&
      (fact.globMode === "module" ? fact.globQuery === null : typeof fact.globQuery === "string") && fact.unknown === undefined
    : typeof fact.unknown === "string";
}

function validFact(fact: unknown): fact is ImportFact {
  if (!isRecord(fact) || Object.keys(fact).some(key => !factKeys.has(key))) return false;
  const glob = fact.form === "vite-glob";
  const dynamicLoad = fact.form === "dynamic-import" || fact.form === "require";
  const hasGlobMetadata = fact.globPatterns !== undefined || fact.globMode !== undefined || fact.globQuery !== undefined;
  return (fact.specifier === null || typeof fact.specifier === "string") &&
    (glob ? validGlob(fact, hasGlobMetadata) : !hasGlobMetadata && fact.importedNames !== undefined && typeof fact.form === "string" && importForms.has(fact.form)) &&
    (fact.kind === "value" || fact.kind === "type") && validPosition(fact.line, fact.column) &&
    (fact.forwarded === undefined || validForwarded(fact.forwarded)) &&
    (fact.surface === undefined || validSurface(fact.surface)) &&
    (fact.importedNames === undefined || fact.importedNames === null || strings(fact.importedNames)) &&
    (fact.inlineTypes === undefined || fact.inlineTypes === true && fact.kind === "type") &&
    (fact.unknown === undefined || typeof fact.unknown === "string") &&
    (fact.code === undefined || dynamicLoad && typeof fact.code === "string" && fact.code.length > 0);
}

function validSyntaxFacts(facts: unknown): facts is SyntaxFacts {
  if (!isRecord(facts) || Object.keys(facts).some(key => key !== "imports" && key !== "declarations")) return false;
  return Array.isArray(facts.imports) && facts.imports.every((item: unknown) => validFact(item)) &&
    Array.isArray(facts.declarations) && facts.declarations.every((item: unknown) => isRecord(item) && typeof item.exported === "string" &&
      positiveInteger(item.line) &&
      (item.parameter === undefined || nonnegativeInteger(item.parameter)) &&
      (item.creates === undefined || typeof item.creates === "boolean"));
}

/** Cache syntactically valid import facts, including recognized unknown candidates. */
export function createImportFactsCache(options: FactsOptions): ReturnType<typeof createFileFactsCache<SyntaxFacts>> {
  return createFileFactsCache<SyntaxFacts>({ ...options, kind: "import-syntax",
    validateFacts: validSyntaxFacts });
}
