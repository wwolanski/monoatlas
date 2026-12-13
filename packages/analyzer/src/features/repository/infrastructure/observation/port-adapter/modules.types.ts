import type { SourceModule } from "#src/features/repository/infrastructure/observation/port-adapter/ast.types.js";

import type ts from "typescript";

export interface DeclarationRecord { name: string; declaration: ts.Node; kind: "type" | "value" }

export interface Reexport { from: string; typeOnly: boolean }

export interface ImportedName extends Reexport { name: string; namespace?: boolean }

export type ExportEntry = { exportName: string; typeOnly: boolean } & (
  (DeclarationRecord & { node?: never }) |
  ({ localName: string; node: ts.ExportSpecifier; declaration?: never } &
    ({ kind: "alias" } | { kind: "reexport"; from: string }))
);

export interface ModuleRecords extends SourceModule {
  declarations: Map<string, DeclarationRecord>;
  imports: Map<string, ImportedName>;
  exportEntries: Map<string, ExportEntry>;
  stars: Reexport[];
  unsupportedExports: ts.Node[];
  typedefs: Map<string, ts.TypeNode | null>;
  moduleTypedefs: Map<string, ts.TypeNode>;
}

export interface ResolvedExport extends DeclarationRecord {
  status: "resolved"; file: string; exportName?: string; typeOnly?: boolean; jsdocTypedef?: boolean;
}

export type ExportResolution = ResolvedExport | { status: "missing"; reason?: never } | { status: "unknown"; reason: string };
