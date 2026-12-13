import ts from "typescript";

import { type SourceModule, bindingNames, isExported, staticName } from "#src/features/repository/infrastructure/observation/port-adapter/ast.js";

interface DeclarationRecord { name: string; declaration: ts.Node; kind: "type" | "value" }
interface Reexport { from: string; typeOnly: boolean }
export interface ImportedName extends Reexport { name: string; namespace?: boolean }
type ExportEntry = { exportName: string; typeOnly: boolean } & (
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
type Load = (file: string) => SourceModule | null;
type Resolve = (file: string, from: string, kind?: "type") => { file: string | null; reason?: string };

const recordsByModule = new WeakMap<SourceModule, ModuleRecords>();

function addDeclaration(declarations: ModuleRecords["declarations"], name: string | undefined, declaration: ts.Node,
  kind: DeclarationRecord["kind"], exported: boolean) {
  if (!name) return;
  const entry = { name, declaration, kind };
  declarations.set(name, entry);
  if (exported) return entry;
  return null;
}

function collectTopLevel(module: SourceModule): ModuleRecords {
  const known = recordsByModule.get(module);
  if (known) return known;
  const declarations = new Map<string, DeclarationRecord>();
  const exports = new Map<string, ExportEntry>();
  const imports = new Map<string, ImportedName>();
  const stars = [];
  const unsupportedExports = [];

  for (const statement of module.sourceFile.statements) {
    const exported = isExported(statement);
    if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) ||
      ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement) || ts.isEnumDeclaration(statement)) {
      const name = statement.name?.text;
      const kind = ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement) ? "type" : "value";
      const entry = addDeclaration(declarations, name, statement, kind, exported);
      if (entry) {
        const exportName = statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword)
          ? "default" : entry.name;
        exports.set(exportName, { ...entry, exportName, typeOnly: false });
      }
      if (exported && !name) unsupportedExports.push(statement);
      continue;
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        for (const name of bindingNames(declaration.name)) {
          const entry = addDeclaration(declarations, name, declaration, "value", exported);
          if (entry) exports.set(name, { ...entry, exportName: name, typeOnly: false });
        }
        if (exported && !ts.isIdentifier(declaration.name)) unsupportedExports.push(declaration);
      }
      continue;
    }
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      const clause = statement.importClause;
      if (!clause) continue;
      const from = statement.moduleSpecifier.text;
      if (clause.name) imports.set(clause.name.text, { from, name: "default", typeOnly: clause.isTypeOnly });
      if (!clause.namedBindings) continue;
      if (ts.isNamespaceImport(clause.namedBindings)) {
        imports.set(clause.namedBindings.name.text, { from, name: "*", typeOnly: clause.isTypeOnly, namespace: true });
      } else {
        for (const element of clause.namedBindings.elements) {
          imports.set(element.name.text, {
            from,
            name: (element.propertyName ?? element.name).text,
            typeOnly: clause.isTypeOnly || element.isTypeOnly,
          });
        }
      }
      continue;
    }
    if (ts.isExportDeclaration(statement)) {
      const from = statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)
        ? statement.moduleSpecifier.text
        : null;
      if (!statement.exportClause) {
        if (from) stars.push({ from, typeOnly: statement.isTypeOnly });
        else unsupportedExports.push(statement);
        continue;
      }
      if (ts.isNamedExports(statement.exportClause)) {
        for (const element of statement.exportClause.elements) {
          const exportName = element.name.text;
          const localName = (element.propertyName ?? element.name).text;
          const typeOnly = statement.isTypeOnly || element.isTypeOnly;
          exports.set(exportName, from
            ? { exportName, localName, from, typeOnly, kind: "reexport", node: element }
            : { exportName, localName, typeOnly, kind: "alias", node: element });
        }
      } else if (from) {
        unsupportedExports.push(statement);
      }
      continue;
    }
    if (ts.isExportAssignment(statement)) unsupportedExports.push(statement);
  }

  const records = Object.assign(module, { declarations, exportEntries: exports, imports, stars, unsupportedExports,
    typedefs: collectTypedefs(module.sourceFile), moduleTypedefs: collectModuleTypedefs(module.sourceFile) });
  recordsByModule.set(module, records);
  return records;
}

function docTags(node: ts.Node & { jsDoc?: readonly ts.JSDoc[] }) {
  return [...(node.jsDoc ?? []).flatMap((doc) => doc.tags ?? []), ...ts.getJSDocTags(node)];
}

function typedefType(tag: ts.JSDocTypedefTag) {
  // @typedef {object} with @property tags stores the literal directly.
  return tag.typeExpression?.kind === ts.SyntaxKind.JSDocTypeLiteral
    ? tag.typeExpression : tag.typeExpression?.type ?? (tag.fullName as { typeArguments?: ts.NodeArray<ts.TypeNode> } | undefined)?.typeArguments?.[0] ?? null;
}

function collectTypedefs(sourceFile: ts.SourceFile) {
  const typedefs = new Map<string, ts.TypeNode | null>();
  function visit(node: ts.Node) {
    const tags = docTags(node);
    for (const tag of tags) {
      if (!ts.isJSDocTypedefTag(tag)) continue;
      const name = tag.name && staticName(tag.name);
      if (name) typedefs.set(name, typedefType(tag));
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return typedefs;
}

export function collectModuleTypedefs(sourceFile: ts.SourceFile): Map<string, ts.TypeNode> {
  const typedefs = new Map<string, ts.TypeNode>();
  for (const statement of sourceFile.statements) {
    const tags = docTags(statement);
    for (const tag of tags) {
      if (!ts.isJSDocTypedefTag(tag)) continue;
      const name = tag.name && staticName(tag.name);
      const type = typedefType(tag);
      if (name && type) typedefs.set(name, type);
    }
  }
  return typedefs;
}

export function moduleRecords(module: SourceModule): ModuleRecords {
  return collectTopLevel(module);
}

function resolveReexport(file: string, { from, typeOnly }: Reexport, name: string, load: Load, resolveSpecifier: Resolve, seen: Set<string>): ExportResolution {
  const target = resolveSpecifier(file, from, typeOnly ? "type" : undefined);
  if (!target.file) return { status: "unknown", reason: target.reason ?? "unresolved-reexport" };
  const targetModule = load(target.file);
  if (!targetModule) return { status: "unknown", reason: "source-file-unavailable" };
  const result = resolveExport(targetModule, name, load, resolveSpecifier, seen);
  return result.status === "resolved" ? { ...result, typeOnly: Boolean(result.typeOnly || typeOnly) } : result;
}

export function resolveExport(module: SourceModule | null, name: string, load: Load, resolveSpecifier: Resolve, seen = new Set<string>()): ExportResolution {
  if (!module) return { status: "missing" };
  const key = `${module.file}#${name}`;
  if (seen.has(key)) return { status: "unknown", reason: "cyclic-reexport" };
  const next = new Set(seen).add(key);
  const records = moduleRecords(module);
  const entry = records.exportEntries.get(name);
  if (entry) {
    if (entry.kind === "reexport") {
      return resolveReexport(module.file, entry, entry.localName, load, resolveSpecifier, next);
    }
    if (entry.kind === "alias") {
      const imported = records.imports.get(entry.localName);
      if (imported) {
        const reexport = { from: imported.from, typeOnly: entry.typeOnly || imported.typeOnly };
        return resolveReexport(module.file, reexport, imported.name, load, resolveSpecifier, next);
      }
      const declaration = records.declarations.get(entry.localName);
      if (declaration) {
        return { status: "resolved", file: module.file, name: entry.localName, declaration: declaration.declaration, kind: declaration.kind, typeOnly: entry.typeOnly };
      }
      const typedef = ts.isExternalModule(module.sourceFile) && records.moduleTypedefs.get(entry.localName);
      return typedef
        ? { status: "resolved", file: module.file, name: entry.localName, declaration: typedef, kind: "type", typeOnly: true, jsdocTypedef: true }
        : { status: "unknown", reason: "unresolved-export-alias" };
    }
    return { status: "resolved", file: module.file, name: entry.name, exportName: name, declaration: entry.declaration, kind: entry.kind, typeOnly: entry.typeOnly };
  }
  const typedef = ts.isExternalModule(module.sourceFile) && records.moduleTypedefs.get(name);
  if (typedef) {
    return { status: "resolved", file: module.file, name, declaration: typedef, kind: "type", typeOnly: true, jsdocTypedef: true };
  }
  if (name === "default") return { status: "missing" };
  if (records.unsupportedExports.some((statement) => ts.isExportDeclaration(statement) &&
      statement.exportClause && ts.isNamespaceExport(statement.exportClause) && statement.exportClause.name.text === name)) {
    return { status: "unknown", reason: "unsupported-namespace-reexport" };
  }

  let match: ResolvedExport | null = null;
  let unresolved = null;
  for (const star of records.stars ?? []) {
    const result = resolveReexport(module.file, star, name, load, resolveSpecifier, next);
    if (result.status === "unknown") {
      unresolved ??= result.reason === "external-module" ? "unresolved-wildcard-reexport" : result.reason;
    }
    if (result.status !== "resolved") continue;
    if (match && (match.file !== result.file || match.name !== result.name)) {
      return { status: "unknown", reason: "ambiguous-reexport" };
    }
    const typeOnly: boolean | undefined = result.typeOnly && (match ? match.typeOnly ?? true : true);
    match = { ...result, typeOnly };
  }

  // An unresolved branch can still supply a conflicting binding.
  if (unresolved) return { status: "unknown", reason: unresolved };
  return match ?? { status: "missing" };
}
