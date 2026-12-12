import ts from "typescript";

import { bindingNames, isExported, staticName } from "#src/features/repository/infrastructure/adapters/out/port-adapter/ast.js";

function addDeclaration(declarations, name, declaration, kind, exported) {
  if (!name) return;
  const entry = { name, declaration, kind };
  declarations.set(name, entry);
  if (exported) return entry;
  return null;
}

function collectTopLevel(module) {
  if (module.exportEntries) return module;
  const declarations = new Map();
  const exports = new Map();
  const imports = new Map();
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
          ? "default" : name;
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

  module.declarations = declarations;
  module.exportEntries = exports;
  module.imports = imports;
  module.stars = stars;
  module.unsupportedExports = unsupportedExports;
  module.typedefs = collectTypedefs(module.sourceFile);
  module.moduleTypedefs = collectModuleTypedefs(module.sourceFile);
  return module;
}

function typedefType(tag) {
  // @typedef {object} with @property tags stores the literal directly.
  return tag.typeExpression?.kind === ts.SyntaxKind.JSDocTypeLiteral
    ? tag.typeExpression : tag.typeExpression?.type ?? tag.fullName?.typeArguments?.[0] ?? null;
}

function collectTypedefs(sourceFile) {
  const typedefs = new Map();
  function visit(node) {
    const tags = [...(node.jsDoc ?? []).flatMap((doc) => doc.tags ?? []), ...ts.getJSDocTags(node)];
    for (const tag of tags) {
      if (tag.kind !== ts.SyntaxKind.JSDocTypedefTag) continue;
      const name = tag.name && staticName(tag.name);
      if (name) typedefs.set(name, typedefType(tag));
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return typedefs;
}

export function collectModuleTypedefs(sourceFile) {
  const typedefs = new Map();
  for (const statement of sourceFile.statements) {
    const tags = [...(statement.jsDoc ?? []).flatMap((doc) => doc.tags ?? []), ...ts.getJSDocTags(statement)];
    for (const tag of tags) {
      if (tag.kind !== ts.SyntaxKind.JSDocTypedefTag) continue;
      const name = tag.name && staticName(tag.name);
      const type = typedefType(tag);
      if (name && type) typedefs.set(name, type);
    }
  }
  return typedefs;
}

export function moduleRecords(module) {
  return collectTopLevel(module);
}

function resolveReexport(file, { from, typeOnly }, name, load, resolveSpecifier, seen) {
  const target = resolveSpecifier(file, from, typeOnly ? "type" : undefined);
  if (!target.file) return { status: "unknown", reason: target.reason ?? "unresolved-reexport" };
  const targetModule = load(target.file);
  if (!targetModule) return { status: "unknown", reason: "source-file-unavailable" };
  const result = resolveExport(targetModule, name, load, resolveSpecifier, seen);
  return result.status === "resolved" ? { ...result, typeOnly: Boolean(result.typeOnly || typeOnly) } : result;
}

export function resolveExport(module, name, load, resolveSpecifier, seen = new Set()) {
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

  let match = null;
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
    const typeOnly = result.typeOnly && (match?.typeOnly ?? true);
    match = { ...result, typeOnly };
  }

  // An unresolved branch can still supply a conflicting binding.
  if (unresolved) return { status: "unknown", reason: unresolved };
  return match ?? { status: "missing" };
}
