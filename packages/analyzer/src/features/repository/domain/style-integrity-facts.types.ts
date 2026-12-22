/** Static observations only; absence is meaningful only when the relevant input is complete. */
export interface StylePosition { line: number; column: number }
interface StyleModuleExport extends StylePosition { name: string }
interface StyleModuleRead extends StylePosition { binding: string; key: string | null; specifier: string; target: string | null }
interface StyleCustomPropertyFact extends StylePosition { name: string; operation: "read" | "write"; fallback: boolean; supply: boolean }
interface StyleDomContractFact extends StylePosition { kind: "attribute" | "custom-property" | "container"; name: string; operation: "read" | "write" }
interface StyleClassGroup extends StylePosition { classes: { specifier: string; target: string | null; key: string }[] }
interface StyleClassDeclaration extends StylePosition { className: string; property: string; value: string; important: boolean; layer: string | null; conditions: string[] }
interface StyleFactUnknown extends StylePosition { kind: string; reason: string }
interface StyleGraphImport extends StylePosition { kind: string; specifier: string; target: string | null }
interface StyleDuplicateDeclaration extends StylePosition { selector: string; property: string; value: string; firstLine: number; firstColumn: number }
export interface StyleSourceFacts {
  file: string;
  imports: StyleGraphImport[];
  duplicateDeclarations: StyleDuplicateDeclaration[];
  moduleExports: StyleModuleExport[];
  moduleReads: StyleModuleRead[];
  customProperties: StyleCustomPropertyFact[];
  domContracts: StyleDomContractFact[];
  classGroups: StyleClassGroup[];
  declarations: StyleClassDeclaration[];
  unknown: StyleFactUnknown[];
}

/** Parse source using the caller’s owner-scoped import resolver. */
export type StyleIntegrityParser = (contents: string, file: string, resolveTarget?: (specifier: string) => string | null) => StyleSourceFacts;
