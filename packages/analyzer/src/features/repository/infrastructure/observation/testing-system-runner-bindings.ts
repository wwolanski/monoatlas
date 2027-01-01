import fs from "node:fs";
import path from "node:path";

import ts from "typescript";

import type { ModuleCache, ModuleOptions, Runner, RunnerBindings } from "#src/features/repository/infrastructure/observation/testing-system-runner-bindings.types.js";

export function parseDiagnostics(source: ts.SourceFile): readonly ts.Diagnostic[] {
  return (source as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics ?? [];
}

const TEST_RUNNER_MODULES = new Set(["vitest", "node:test", "@playwright/test", "playwright/test"]);

const SCRIPT_EXTENSIONS = [".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"];

export function resolveLocalScript(root: string, importer: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) return null;
  const base = path.resolve(path.dirname(importer), specifier);
  const candidates = path.extname(base)
    ? [base, ...([".js", ".jsx", ".mjs", ".cjs"].includes(path.extname(base))
      ? [base.slice(0, -path.extname(base).length) + ({ ".js": ".ts", ".jsx": ".tsx", ".mjs": ".mts", ".cjs": ".cts" }[path.extname(base)])]
      : [])]
    : [...SCRIPT_EXTENSIONS.map((extension) => `${base}${extension}`), ...SCRIPT_EXTENSIONS.map((extension) => path.join(base, `index${extension}`))];
  const absoluteRoot = path.resolve(root);
  return candidates.find((candidate) => {
    if (!candidate.startsWith(`${absoluteRoot}${path.sep}`)) return false;
    try {
      const stat = fs.lstatSync(candidate);
      if (!stat.isFile()) return false;
      const realRoot = fs.realpathSync(absoluteRoot);
      const realCandidate = fs.realpathSync(candidate);
      const relative = path.relative(realRoot, realCandidate);
      return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
    } catch { return false; }
  }) ?? null;
}

export function runnerForModule(module: string): Runner | null {
  if (!TEST_RUNNER_MODULES.has(module)) return null;
  return module === "node:test" ? "node-test" : module.includes("playwright") ? "playwright" : "vitest";
}

function localRunnerProvenance(sourceFile: ts.SourceFile, imported: RunnerBindings): RunnerBindings {
  const localProvenance: RunnerBindings = new Map();
  for (const [name, provenance] of imported) localProvenance.set(name, provenance);
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement) || !(statement.declarationList.flags & ts.NodeFlags.Const)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || !declaration.initializer) continue;
      let provenance = ts.isIdentifier(declaration.initializer) ? localProvenance.get(declaration.initializer.text) : null;
      if (!provenance && ts.isCallExpression(declaration.initializer) && ts.isPropertyAccessExpression(declaration.initializer.expression) &&
          declaration.initializer.expression.name.text === "extend" && ts.isIdentifier(declaration.initializer.expression.expression)) {
        const base = localProvenance.get(declaration.initializer.expression.expression.text);
        if (base?.runner === "playwright" && base.importedName === "test") provenance = base;
      }
      if (provenance) localProvenance.set(declaration.name.text, provenance);
    }
  }

  return localProvenance;
}

function importedRunnerBindings(sourceFile: ts.SourceFile, root: string, absolute: string, cache: ModuleCache, active: Set<string>): RunnerBindings {
  const imported: RunnerBindings = new Map();
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || statement.importClause?.isTypeOnly || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const module = statement.moduleSpecifier.text;
    const runner = runnerForModule(module);
    const bindings = statement.importClause?.namedBindings;
    if (runner && bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) if (!element.isTypeOnly) {
        imported.set(element.name.text, { runner, importedName: element.propertyName?.text ?? element.name.text });
      }
    }
    if (!runner) {
      const target = resolveLocalScript(root, absolute, module);
      if (!target) continue;
      const exports = localModuleRunnerExports(root, target, cache, active);
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          if (element.isTypeOnly) continue;
          const importedName = element.propertyName?.text ?? element.name.text;
          const provenance = exports.get(importedName);
          if (provenance) imported.set(element.name.text, provenance);
        }
      }
    }
  }

  return imported;
}

/** Resolve only statically named exports from local modules. No module code is evaluated. */
function localModuleRunnerExports(root: string, filename: string, cache: ModuleCache, active: Set<string> = new Set()): RunnerBindings {
  const absolute = path.resolve(filename);
  if (cache.has(absolute)) return cache.get(absolute)!;
  if (active.has(absolute)) return new Map();
  active.add(absolute);
  let sourceFile;
  try {
    const source = fs.readFileSync(absolute, "utf8");
    sourceFile = ts.createSourceFile(absolute, source, ts.ScriptTarget.Latest, true,
      /\.[cm]?[jt]sx?$/i.test(absolute) && /\.[cm]?(?:j|t)sx$/i.test(absolute) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  } catch {
    active.delete(absolute);
    return new Map();
  }
  if (parseDiagnostics(sourceFile).length) {
    active.delete(absolute);
    return new Map();
  }

  const imported = importedRunnerBindings(sourceFile, root, absolute, cache, active);

  const localProvenance = localRunnerProvenance(sourceFile, imported);

  const result: RunnerBindings = new Map();
  const addExport = (localName: string, exportedName: string) => {
    const provenance = localProvenance.get(localName);
    if (provenance) result.set(exportedName, provenance);
  };
  for (const statement of sourceFile.statements) {
    if (ts.isExportDeclaration(statement)) {
      if (statement.isTypeOnly || !statement.exportClause || !ts.isNamedExports(statement.exportClause)) continue;
      const module = statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier) ? statement.moduleSpecifier.text : null;
      const runner = runnerForModule(module ?? "");
      const target = module ? resolveLocalScript(root, absolute, module) : null;
      const exports = target ? localModuleRunnerExports(root, target, cache, active) : null;
      for (const element of statement.exportClause.elements) {
        if (element.isTypeOnly) continue;
        const localName = element.propertyName?.text ?? element.name.text;
        const exportedName = element.name.text;
        const provenance = runner ? { runner, importedName: localName }
          : module ? exports?.get(localName) : localProvenance.get(localName);
        if (provenance) result.set(exportedName, provenance);
      }
    } else if (ts.isVariableStatement(statement) && statement.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword)) {
      for (const declaration of statement.declarationList.declarations) if (ts.isIdentifier(declaration.name)) addExport(declaration.name.text, declaration.name.text);
    }
  }
  cache.set(absolute, result);
  active.delete(absolute);
  return result;
}

export function resolveLocalRunnerBindingsWith(useResolveLocalScript: typeof resolveLocalScript, sourceFile: ts.SourceFile, { root, filename, moduleCache = new Map() }: ModuleOptions = {}): RunnerBindings {
  const bindings: RunnerBindings = new Map();
  if (!root || !filename) return bindings;
  const importer = path.resolve(root, filename);
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || statement.importClause?.isTypeOnly || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const named = statement.importClause?.namedBindings;
    if (!named || !ts.isNamedImports(named)) continue;
    const target = useResolveLocalScript(root, importer, statement.moduleSpecifier.text);
    if (!target) continue;
    const exports = localModuleRunnerExports(root, target, moduleCache);
    for (const element of named.elements) {
      if (element.isTypeOnly) continue;
      const importedName = element.propertyName?.text ?? element.name.text;
      const provenance = exports.get(importedName);
      if (provenance) bindings.set(element.name.text, provenance);
    }
  }
  return bindings;
}

export const resolveLocalRunnerBindings = resolveLocalRunnerBindingsWith.bind(undefined, resolveLocalScript);
