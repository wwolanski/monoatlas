import fs from "node:fs";

import ts from "typescript";

import type { Settings } from "#src/features/repository/application/ports/in/types/module-resolution-settings-port.js";
import type { resolveModuleSpecifier } from "#src/features/repository/infrastructure/observation/module-specifier-resolver.js";

interface Origin { file?: string; package?: string; name: string; transparentReexport?: boolean }

function bindingNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  if (ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)) {
    return name.elements.flatMap((element) => ts.isOmittedExpression(element) ? [] : bindingNames(element.name));
  }
  return [];
}

type LocalImport = { from: string; name: string };

function localImports(ast: ts.SourceFile, includeTypes: boolean): Map<string, LocalImport> {
  const imports = new Map<string, LocalImport>();
  for (const statement of ast.statements) {
    if (!ts.isImportDeclaration(statement) || !statement.importClause || !includeTypes && statement.importClause.isTypeOnly ||
      !ts.isStringLiteralLike(statement.moduleSpecifier)) continue;
    const clause = statement.importClause;
    const from = statement.moduleSpecifier.text;
    if (clause.name) imports.set(clause.name.text, { from, name: "default" });
    const bindings = clause.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const item of bindings.elements) if (includeTypes || !item.isTypeOnly) {
        imports.set(item.name.text, { from, name: (item.propertyName ?? item.name).text });
      }
    } else if (bindings) imports.set(bindings.name.text, { from, name: "*" });
  }
  return imports;
}

interface ExportResults { origins: Origin[]; stars: string[]; explicit: boolean; hasLocalExport: boolean; hasForwardedExport: boolean }
type FollowImport = (file: string, specifier: string, name: string, kind: string, seen: Set<string>) => Origin[];

function inspectExports(ast: ts.SourceFile, requestedName: string, kind: string, includeTypes: boolean,
  imports: Map<string, LocalImport>, follow: FollowImport, file: string, seen: Set<string>): ExportResults {
  const result: ExportResults = { origins: [], stars: [], explicit: false, hasLocalExport: false, hasForwardedExport: false };
  for (const statement of ast.statements) {
    if (ts.isExportAssignment(statement) && !statement.isExportEquals && (requestedName === "default" || requestedName === "*")) {
      result.explicit = true;
      const expression = statement.expression;
      const localName = ts.isIdentifier(expression) ? expression.text
        : ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression) ? expression.expression.text : null;
      const imported = localName === null ? undefined : imports.get(localName);
      if (imported) {
        result.hasForwardedExport = true;
        result.origins.push(...follow(file, imported.from,
          ts.isPropertyAccessExpression(expression) ? expression.name.text : imported.name, kind, seen));
      } else result.hasLocalExport = true;
    }
    const exported = ts.canHaveModifiers(statement) && ts.getModifiers(statement)?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword);
    if (exported && !ts.isExportDeclaration(statement)) {
      if (matchesLocalExport(statement, requestedName, includeTypes)) {
        result.explicit = true;
        result.hasLocalExport = true;
      }
    }
    if (!ts.isExportDeclaration(statement) || !includeTypes && statement.isTypeOnly) continue;
    const from = statement.moduleSpecifier && ts.isStringLiteralLike(statement.moduleSpecifier) ? statement.moduleSpecifier.text : undefined;
    if (!statement.exportClause && from && requestedName !== "default") result.stars.push(from);
    const clause = statement.exportClause;
    if (clause && ts.isNamedExports(clause)) {
      for (const item of clause.elements) {
        if (!includeTypes && item.isTypeOnly || requestedName !== "*" && item.name.text !== requestedName) continue;
        result.explicit = true;
        const localName = (item.propertyName ?? item.name).text;
        const imported = imports.get(localName);
        if (from) {
          result.hasForwardedExport = true;
          result.origins.push(...follow(file, from, localName, kind, seen));
        } else if (imported) {
          result.hasForwardedExport = true;
          result.origins.push(...follow(file, imported.from, imported.name, kind, seen));
        } else {
          result.hasLocalExport = true;
          result.origins.push({ file, name: localName });
        }
      }
    } else if (clause && ts.isNamespaceExport(clause) && from &&
      (requestedName === "*" || clause.name.text === requestedName)) {
      result.explicit = true;
      result.hasForwardedExport = true;
      result.origins.push(...follow(file, from, "*", kind, seen));
    }
  }
  return result;
}

function matchesLocalExport(statement: ts.Statement, requestedName: string, includeTypes: boolean): boolean {
  const names = ts.isVariableStatement(statement) ? statement.declarationList.declarations.flatMap(declaration => bindingNames(declaration.name))
    : "name" in statement && statement.name && typeof statement.name === "object" && "text" in statement.name ? [statement.name.text] : [];
      if (ts.canHaveModifiers(statement) && ts.getModifiers(statement)?.some(modifier => modifier.kind === ts.SyntaxKind.DefaultKeyword)) names.push("default");
  const runtime = !ts.isInterfaceDeclaration(statement) && !ts.isTypeAliasDeclaration(statement);
  return (includeTypes || runtime) && (requestedName === "*" ? names.length > 0 : names.includes(requestedName));
}

/** Static ESM provenance only. Wrappers and computed exports are not inferred. */
export function createImportOriginsWith(useResolveModuleSpecifier: typeof resolveModuleSpecifier, settings: Settings, cwd: string, { includeTypes = false, onUnresolved = (): void => {} }: { includeTypes?: boolean; onUnresolved?: (issue: { importerPath: string; specifier: string; reason: string }) => void } = {}): (importerPath: string, specifier: string, name?: string, kind?: string, seen?: Set<string>) => Origin[] {
  const sources: Map<string, ts.SourceFile | null> = settings?.resolverContext?.cache("import-origin-sources", () => new Map<string, ts.SourceFile | null>()) ?? new Map<string, ts.SourceFile | null>();
  function source(file: string) {
    if (!sources.has(file)) {
      try { sources.set(file, ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true)); }
      catch (error) {
        if (!["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
        sources.set(file, null);
      }
    }
    return sources.get(file);
  }
  function resolve(importerPath: string, specifier: string, name = "*", kind = "value", seen = new Set<string>()): Origin[] {
    const result = useResolveModuleSpecifier({ importerPath, specifier, settings, cwd, kind });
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
    const imports = localImports(ast, includeTypes);
    const exports = inspectExports(ast, name, kind, includeTypes, imports, resolve, file, next);
    if (!exports.explicit || name === "*") for (const from of exports.stars) {
      exports.hasForwardedExport = true;
      exports.origins.push(...resolve(file, from, name, kind, next));
    }
    // Retain the local boundary too: helper exports belong to their source module.
    return [{ file, name, ...(exports.hasForwardedExport && !exports.hasLocalExport ? { transparentReexport: true } : {}) }, ...exports.origins];
  }
  return resolve;
}
