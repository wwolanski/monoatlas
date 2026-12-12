import fs from "node:fs";

import ts from "typescript";

import { resolveModuleSpecifier } from "#src/features/repository/infrastructure/adapters/out/module-specifier-resolver.js";

function bindingNames(name) {
  if (ts.isIdentifier(name)) return [name.text];
  if (ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)) {
    return name.elements.flatMap((element) => ts.isOmittedExpression(element) ? [] : bindingNames(element.name));
  }
  return [];
}

/** Static ESM provenance only. Wrappers and computed exports are not inferred. */
export function createImportOrigins(settings, cwd, { includeTypes = false, onUnresolved = () => {} } = {}) {
  const sources = settings?.resolverContext?.cache("import-origin-sources", () => new Map()) ?? new Map();
  function source(file) {
    if (!sources.has(file)) {
      try { sources.set(file, ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true)); }
      catch (error) {
        if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error;
        sources.set(file, null);
      }
    }
    return sources.get(file);
  }
  function resolve(importerPath, specifier, name = "*", kind = "value", seen = new Set()) {
    const result = resolveModuleSpecifier({ importerPath, specifier, settings, cwd, kind });
    if (!result) return [{ package: specifier, name }];
    const file = result.target;
    if (!file) {
      onUnresolved({ importerPath, specifier, reason: "The local import has no unique resolved source." });
      return [];
    }
    const key = `${file}:${name}`;
    if (seen.has(key)) return [];
    const next = new Set([...seen, key]);
    const ast = source(file);
    if (!ast) {
      onUnresolved({ importerPath, specifier, reason: "The resolved import source is unavailable." });
      return [];
    }
    const origins = [];
    const stars = [];
    let explicit = false;
    let hasLocalExport = false;
    let hasForwardedExport = false;
    const imports = new Map();
    for (const statement of ast.statements) {
      if (!ts.isImportDeclaration(statement) || !statement.importClause || !includeTypes && statement.importClause.isTypeOnly) continue;
      const clause = statement.importClause;
      const from = statement.moduleSpecifier.text;
      if (clause.name) imports.set(clause.name.text, { from, name: "default" });
      if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const item of clause.namedBindings.elements) if (includeTypes || !item.isTypeOnly) imports.set(item.name.text, { from, name: (item.propertyName ?? item.name).text });
      } else if (clause.namedBindings) imports.set(clause.namedBindings.name.text, { from, name: "*" });
    }
    for (const statement of ast.statements) {
      if (ts.isExportAssignment(statement) && !statement.isExportEquals && (name === "default" || name === "*")) {
        explicit = true;
        const expression = statement.expression;
        const localName = ts.isIdentifier(expression) ? expression.text
          : ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression) ? expression.expression.text : null;
        const imported = imports.get(localName);
        if (imported) {
          hasForwardedExport = true;
          origins.push(...resolve(file, imported.from,
            ts.isPropertyAccessExpression(expression) ? expression.name.text : imported.name, kind, next));
        } else hasLocalExport = true;
      }
      const exported = statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
      if (exported && !ts.isExportDeclaration(statement)) {
        const names = ts.isVariableStatement(statement) ? statement.declarationList.declarations
          .flatMap((declaration) => bindingNames(declaration.name))
          : statement.name ? [statement.name.text] : [];
        if (statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword)) names.push("default");
        const runtimeDeclaration = !ts.isInterfaceDeclaration(statement) && !ts.isTypeAliasDeclaration(statement);
        if ((includeTypes || runtimeDeclaration) && (name === "*" ? names.length > 0 : names.includes(name))) {
          explicit = true;
          hasLocalExport = true;
        }
      }
      if (!ts.isExportDeclaration(statement) || !includeTypes && statement.isTypeOnly) continue;
      const from = statement.moduleSpecifier?.text;
      if (!statement.exportClause && from && name !== "default") stars.push(from);
      if (statement.exportClause && ts.isNamedExports(statement.exportClause)) {
        for (const item of statement.exportClause.elements) {
          if (!includeTypes && item.isTypeOnly || (name !== "*" && item.name.text !== name)) continue;
          explicit = true;
          const localName = (item.propertyName ?? item.name).text;
          const imported = imports.get(localName);
          if (from) {
            hasForwardedExport = true;
            origins.push(...resolve(file, from, localName, kind, next));
          } else if (imported) {
            hasForwardedExport = true;
            origins.push(...resolve(file, imported.from, imported.name, kind, next));
          } else {
            hasLocalExport = true;
            origins.push({ file, name: localName });
          }
        }
      } else if (statement.exportClause && ts.isNamespaceExport(statement.exportClause) && from &&
        (name === "*" || statement.exportClause.name.text === name)) {
        explicit = true;
        hasForwardedExport = true;
        origins.push(...resolve(file, from, "*", kind, next));
      }
    }
    if (!explicit || name === "*") for (const from of stars) {
      hasForwardedExport = true;
      origins.push(...resolve(file, from, name, kind, next));
    }
    // Retain the local boundary too: helper exports belong to their source module.
    return [{ file, name, ...(hasForwardedExport && !hasLocalExport ? { transparentReexport: true } : {}) }, ...origins];
  }
  return resolve;
}
