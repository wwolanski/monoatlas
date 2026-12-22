import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import ts from "typescript";

import { ruleSettings } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.js";
import type { Context } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import { resolveModuleSpecifier } from "#src/features/repository/typescript.js";

interface ConstantResult { values: string[]; complete: boolean }
const unknown = (): ConstantResult => ({ values: [], complete: false });

/** Prove that the configured import resolves to a source or installed package. */
export function createUiImportResolution(context: Context): (module: string) => boolean {
  const settings = ruleSettings(context);
  const root = path.resolve(settings.root ?? context.cwd ?? process.cwd());
  const importer = path.resolve(context.cwd ?? root, context.physicalFilename ?? context.filename);
  const cache = settings.resolverContext?.cache("ui-configured-import-resolution", () => new Map<string, boolean>()) ?? new Map<string, boolean>();
  return (module) => {
    const key = JSON.stringify([importer, module]);
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    let found = false;
    try {
      const resolution = resolveModuleSpecifier({ importerPath: importer, specifier: module, settings, cwd: root });
      if (resolution) found = !!resolution.target;
      else if (!module.startsWith(".") && !module.startsWith("#") && !module.startsWith("/")) found = path.isAbsolute(createRequire(importer).resolve(module));
    } catch { /* Missing and ambiguous imports remain unproven. */ }
    cache.set(key, found);
    return found;
  };
}

/** Resolve exported immutable string values using the shared module resolver.
 * Only source files inside the repository are read; files are parsed once per
 * resolver context. No project program or consumer code is executed. */
export function createUiStaticImports(context: Context) {
  const settings = ruleSettings(context);
  const root = path.resolve(settings.root ?? context.cwd ?? process.cwd());
  const importer = path.resolve(context.cwd ?? root, context.physicalFilename ?? context.filename);
  const cache = settings.resolverContext?.cache("ui-static-import-source-files", () => new Map<string, ts.SourceFile | null>()) ?? new Map<string, ts.SourceFile | null>();
  function source(file: string) {
    const relative = path.relative(root, file);
    if (relative.startsWith("..") || path.isAbsolute(relative) || relative.split(path.sep).includes("node_modules")) return null;
    if (!cache.has(file)) {
      try {
        const parsed = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
        const diagnostics = (parsed as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics;
        cache.set(file, diagnostics?.length ? null : parsed);
      }
      catch { cache.set(file, null); }
    }
    return cache.get(file) ?? null;
  }
  function localValue(file: ts.SourceFile, name: string, imports: Map<string, { module: string; name: string }>, chain: Set<string>): ConstantResult {
    const declarations = new Map<string, ts.Expression>();
    const duplicate = new Set<string>();
    for (const statement of file.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name)) continue;
        const key = declaration.name.text;
        if (duplicate.has(key) || declarations.has(key)) { duplicate.add(key); declarations.delete(key); }
        else if (statement.declarationList.flags & ts.NodeFlags.Const && declaration.initializer) declarations.set(key, declaration.initializer);
        else duplicate.add(key);
      }
    }
    function value(expression: ts.Expression | undefined, seen: Set<string>): ConstantResult {
      if (!expression) return unknown();
      while (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) || ts.isSatisfiesExpression(expression) || ts.isNonNullExpression(expression) || ts.isTypeAssertionExpression(expression)) expression = expression.expression;
      if (ts.isStringLiteralLike(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) return { values: [expression.text], complete: true };
      if (ts.isIdentifier(expression)) {
        if (seen.has(expression.text)) return unknown();
        const imported = imports.get(expression.text);
        if (imported) return resolve(file.fileName, imported.module, imported.name, chain);
        return value(declarations.get(expression.text), new Set([...seen, expression.text]));
      }
      if (ts.isConditionalExpression(expression) || ts.isBinaryExpression(expression) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(expression.operatorToken.kind)) {
        const parts = ts.isConditionalExpression(expression) ? [expression.whenTrue, expression.whenFalse] : [expression.left, expression.right];
        const results = parts.map(part => value(part, seen));
        return { values: results.flatMap(result => result.values), complete: results.every(result => result.complete) };
      }
      return unknown();
    }
    if (name === "default") {
      const assignment = file.statements.find(ts.isExportAssignment);
      if (assignment && !assignment.isExportEquals) return value(assignment.expression, new Set());
    }
    return value(declarations.get(name), new Set([name]));
  }
  function resolve(importerPath: string, module: string, name: string, seen: Set<string>): ConstantResult {
    const resolved = resolveModuleSpecifier({ importerPath, specifier: module, settings, cwd: root });
    const target = resolved?.target;
    if (!target) return unknown();
    const identity = `${target}:${name}`;
    if (seen.has(identity)) return unknown();
    const next = new Set([...seen, identity]);
    const file = source(target);
    if (!file) return unknown();
    const imports = new Map<string, { module: string; name: string }>();
    for (const statement of file.statements) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteralLike(statement.moduleSpecifier) || !statement.importClause || statement.importClause.isTypeOnly) continue;
      const module = statement.moduleSpecifier.text;
      if (statement.importClause.name) imports.set(statement.importClause.name.text, { module, name: "default" });
      const bindings = statement.importClause.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) for (const binding of bindings.elements) if (!binding.isTypeOnly) imports.set(binding.name.text, { module, name: (binding.propertyName ?? binding.name).text });
    }
    const matches: ConstantResult[] = [];
    const stars: string[] = [];
    for (const statement of file.statements) {
      if (ts.isExportAssignment(statement) && !statement.isExportEquals && name === "default") {
        matches.push(localValue(file, "default", imports, next));
      } else if (ts.isVariableStatement(statement) && statement.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword) && statement.declarationList.declarations.some(declaration => ts.isIdentifier(declaration.name) && declaration.name.text === name)) {
        matches.push(localValue(file, name, imports, next));
      } else if (ts.isExportDeclaration(statement) && !statement.isTypeOnly) {
        const from = statement.moduleSpecifier && ts.isStringLiteralLike(statement.moduleSpecifier) ? statement.moduleSpecifier.text : null;
        if (!statement.exportClause && from && name !== "default") stars.push(from);
        if (!statement.exportClause || !ts.isNamedExports(statement.exportClause)) continue;
        for (const item of statement.exportClause.elements) {
          if (item.isTypeOnly || item.name.text !== name) continue;
          const local = (item.propertyName ?? item.name).text;
          const imported = imports.get(local);
          matches.push(from ? resolve(target, from, local, next) : imported ? resolve(target, imported.module, imported.name, next) : localValue(file, local, imports, next));
        }
      }
    }
    if (matches.length) return matches.length === 1 ? matches[0] : unknown();
    const candidates = stars.map(module => resolve(target, module, name, next));
    // Any unresolved star might contain a competing export.
    return candidates.length === 1 ? candidates[0] : unknown();
  }
  return (module: string, name: string): ConstantResult => {
    try { return resolve(importer, module, name, new Set()); }
    catch { return unknown(); }
  };
}
