import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { Minimatch } from "minimatch";
import ts from "typescript";

import type { testingSystemCatalog } from "#src/features/architecture/index.js";
import { type TestingSystemModel, type TestingSuiteDeclaration } from "#src/features/architecture/index.js";
import { isIgnoredPath } from "#src/features/configuration/index.js";
import type { RepositorySelection } from "#src/features/repository/domain/path-selection.types.js";
import { createFileFactsCache } from "#src/features/repository/infrastructure/observation/file-facts-cache.js";
import { observeRepositorySelection } from "#src/features/repository/infrastructure/observation/path-selection.js";
import { emptyScenarioHeader, parseScenarioHeader, sourceLanguage } from "#src/features/repository/infrastructure/observation/testing-system-scenario.js";

type Owner = Partial<Pick<TestingSystemModel["owners"][number], "sourceRoots" | "sourceRootKinds" | "sourceRootVariants" |
  "generatedSourceRoots" | "testRoot">> & { root: string } & (
  { id?: string; owner: string; management?: string } | { id: string; owner?: never; management?: never }
);
type Suite = Pick<TestingSuiteDeclaration, "id" | "files"> & {
  owner?: string; kind?: string; cwd?: string; runner?: string; runnerVersion?: string; bridgeVersion?: string | null;
  variants?: readonly { id: string }[];
};
type Owners = readonly Owner[];
type Suites = readonly Suite[];
type Roots = Map<string, Owner[]>;
type Selectors = ReturnType<typeof compileSuites>;
type Runner = "node-test" | "vitest" | "playwright";
type RunnerBindings = Map<string, { runner: Runner; importedName: string }>;
type ModuleCache = Map<string, RunnerBindings>;
type DependencyCache = Map<string, { fingerprint: string; targets: string[] }>;
interface ModuleOptions { root?: string; filename?: string; moduleCache?: ModuleCache }
interface WalkOptions {
  owners: Owners; suites: Suites; requiredPaths: string[]; ignorePatterns: readonly string[];
  ownerRoots: Roots; compiledSuites: Selectors;
  selection?: RepositorySelection;
}
interface InventoryOptions {
  root: string; owners?: Owners; suites?: Suites; discoveredFiles?: readonly string[]; assignedTestFiles?: readonly string[];
  filePaths?: readonly string[] | null; ignorePatterns?: readonly string[]; selection?: RepositorySelection;
  selectionSummary?: RepositorySelection["summary"]; selectionAlreadyApplied?: boolean; cacheDirectory?: string;
  scriptDependencies?: DependencyCache;
  observeScript?: (filename: string, fingerprint: string) => void;
}
interface Issue {
  code: string; path: string | null; id?: string; first?: string; owner?: string; role?: string; source?: string;
  names?: string[]; variant?: string; parent?: string; message?: string;
}
interface InventoryFile {
  path: string; role: string; roleOrigin: string; language?: string; symlink?: boolean; candidate?: boolean;
  executable?: boolean; recognition?: string; owner?: string | null; sourceRoot?: string | null; testRoot?: string | null;
  level?: string | null; assignedSuites?: string[]; inventorySource?: string; suiteSelectionReason?: string;
  runner?: Runner; discovered?: boolean; ignoredByConfiguration?: boolean; ignoredRole?: string;
  scenario?: ReturnType<typeof parseScenarioHeader>; parseError?: string | number; discoveryConflict?: boolean; limitations?: string[];
}
type InventoryRecord = (InventoryFile & { stat?: never }) | {
  path: string; stat: { size?: number }; inventorySource?: string; ignoredByConfiguration?: boolean;
};
interface SyntaxFacts {
  runnerFacts: { runner: Runner; topLevel: boolean } | null;
  scenario: ReturnType<typeof parseScenarioHeader> | null;
}
type SyntaxCache = ReturnType<typeof createFileFactsCache<SyntaxFacts>>;
function parseDiagnostics(source: ts.SourceFile) {
  return (source as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics ?? [];
}

const TEST_NAME = /(?:^|\.)(?:test|spec)(?:\.[cm]?[jt]sx?)$/i;
const LEVEL_NAME = /\.(unit|integration|e2e)\.test\.[cm]?[jt]sx?$/i;
const TEST_RUNNER_MODULES = new Set(["vitest", "node:test", "@playwright/test", "playwright/test"]);
const TEST_REGISTRATION_METHODS = new Set(["concurrent", "describe", "each", "fails", "for", "it", "only", "parallel", "retry", "runIf", "sequential", "serial", "skip", "skipIf", "suite", "test", "todo"]);
const OWNER_OUTPUT_DIRECTORIES = new Set(["generated", "dist", "build", "coverage", "test-results", "playwright-report", "release", "releases"]);
const VENDOR_DIRECTORIES = new Set([".git", ".codegraph", "node_modules", "vendor", "vendors", "third_party", "third-party", "site-packages"]);
const VIRTUAL_ENV_DIRECTORIES = new Set([".venv", ".tox", ".nox"]);
const MARKED_VIRTUAL_ENV_DIRECTORIES = new Set(["venv", "env", "virtualenv"]);
const GENERATED_CACHE_DIRECTORIES = new Set(["__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache"]);
const inventorySource = new URL(import.meta.url);
const scenarioSource = new URL(`./testing-system-scenario${path.extname(inventorySource.pathname)}`, inventorySource);
const recognizerDigest = createHash("sha256").update(fs.readFileSync(inventorySource)).update(fs.readFileSync(scenarioSource)).digest("hex");

function normalizePath(value: string) {
  return value.split(path.sep).join("/").replace(/^\.\//, "");
}


/** Return a runner identity only when the declaration names a supported native or bridge family. */
export function testingSuiteRunnerWith(catalog: typeof testingSystemCatalog, suite: Pick<Suite, "runner" | "runnerVersion" | "bridgeVersion">): string | null {
  if (suite?.runner && ["vitest", "node-test", "playwright"].includes(suite.runner)) return suite.runner;
  if (suite?.runner !== "external" || !catalog.bridgeVersions.includes(suite.bridgeVersion ?? "")) return null;
  if (typeof suite.runnerVersion !== "string") return null;
  const match = suite.runnerVersion.match(/^(vitest|node-test|playwright)\/(.+)$/);
  return match?.[2] ? match[1] : null;
}

function testNameFacts(file: string, language: string) {
  const base = path.posix.basename(file);
  const match = base.match(LEVEL_NAME);
  const profiled = language === "python" ? /^test_.+\.py$/i.test(base) || /_test\.py$/i.test(base)
    : language === "csharp" ? /(?:tests|test)\.cs$/i.test(base) : false;
  const oldName = profiled || TEST_NAME.test(base) || /(?:^|\/)__tests__\/[^/]+\.(?:[cm]?[jt]sx?|py|cs)$/i.test(file);
  return { candidate: oldName, level: match?.[1]?.toLowerCase() ?? null, namedLevel: Boolean(match) };
}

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

function runnerForModule(module: string): Runner | null {
  if (!TEST_RUNNER_MODULES.has(module)) return null;
  return module === "node:test" ? "node-test" : module.includes("playwright") ? "playwright" : "vitest";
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

const resolveLocalRunnerBindings = resolveLocalRunnerBindingsWith.bind(undefined, resolveLocalScript);

function recognizedTestRunner(sourceFile: ts.SourceFile, { root, filename, moduleCache }: ModuleOptions = {}): SyntaxFacts["runnerFacts"] {
  const bindings = new Map<string, Runner>();
  const suiteBindings = new Set<string>();
  const namespaceBindings = new Set<string>();
  const bindingDeclarations = new Map<string, Set<ts.VariableDeclaration>>();
  for (const [name, { runner, importedName }] of resolveLocalRunnerBindings(sourceFile, { root, filename, moduleCache })) {
    if (["test", "it", "describe", "suite"].includes(importedName)) bindings.set(name, runner);
    if (["describe", "suite"].includes(importedName)) suiteBindings.add(name);
  }
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || statement.importClause?.isTypeOnly || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const module = statement.moduleSpecifier.text;
    const runner = runnerForModule(module);
    if (!runner) continue;
    const named = statement.importClause?.namedBindings;
    if (named && ts.isNamedImports(named)) for (const element of named.elements) {
      if (element.isTypeOnly) continue;
      const importedName = element.propertyName?.text ?? element.name.text;
      if (["test", "it", "describe", "suite"].includes(importedName)) bindings.set(element.name.text, runner);
      if (["describe", "suite"].includes(importedName)) suiteBindings.add(element.name.text);
    }
    if (named && ts.isNamespaceImport(named)) {
      bindings.set(named.name.text, runner);
      namespaceBindings.add(named.name.text);
    }
    if (module === "node:test" && statement.importClause?.name) bindings.set(statement.importClause.name.text, runner);
  }
  let found = false;
  let topLevel = false;
  let runner: Runner | undefined;
  const bindingNames = (name: ts.BindingName, result = new Set<string>()) => {
    if (ts.isIdentifier(name)) result.add(name.text);
    else if (ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)) {
      for (const element of name.elements) if (ts.isBindingElement(element)) bindingNames(element.name, result);
    }
    return result;
  };
  const declares = (node: ts.Node, name: string) => {
    if (ts.isVariableStatement(node)) return node.declarationList.declarations.some((declaration) =>
      bindingNames(declaration.name).has(name) && !bindingDeclarations.get(name)?.has(declaration));
    if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name?.text === name) return true;
    return false;
  };
  const declaresFunctionVar = (node: ts.SignatureDeclaration, name: string) => {
    let found = false;
    const visitVar = (child: ts.Node) => {
      if (child !== node && ts.isFunctionLike(child)) return;
      if (ts.isVariableDeclarationList(child) && !(child.flags & ts.NodeFlags.BlockScoped) && child.declarations.some((declaration) =>
        bindingNames(declaration.name).has(name) && !bindingDeclarations.get(name)?.has(declaration))) found = true;
      if (!found) ts.forEachChild(child, visitVar);
    };
    if ("body" in node && node.body) visitVar(node.body);
    return found;
  };
  const shadowsBinding = (node: ts.Node, name: string) => {
    let current = node.parent;
    while (current) {
      if (ts.isFunctionLike(current)) {
        if (current.parameters.some((parameter) => bindingNames(parameter.name).has(name))) return true;
        if ((ts.isFunctionExpression(current) || ts.isClassExpression(current)) && current.name?.text === name) return true;
        if (declaresFunctionVar(current, name)) return true;
      }
      if (ts.isCatchClause(current) && current.variableDeclaration && bindingNames(current.variableDeclaration.name).has(name)) return true;
      if (ts.isForStatement(current) || ts.isForInStatement(current) || ts.isForOfStatement(current)) {
        const declaration = current.initializer ?? current.initializer;
        if (declaration && ts.isVariableDeclarationList(declaration) && declaration.declarations.some((entry) => bindingNames(entry.name).has(name))) return true;
      }
      if (ts.isBlock(current) || ts.isSourceFile(current)) {
        if (current.statements.some((statement) => declares(statement, name))) return true;
      }
      current = current.parent;
    }
    return false;
  };
  const rememberBinding = (name: string, declaration: ts.VariableDeclaration) => {
    if (!bindingDeclarations.has(name)) bindingDeclarations.set(name, new Set());
    bindingDeclarations.get(name)!.add(declaration);
  };
  const visitRequireBindings = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.initializer && ts.isCallExpression(node.initializer) &&
        ts.isIdentifier(node.initializer.expression) && node.initializer.expression.text === "require" &&
        !shadowsBinding(node.initializer.expression, "require") && ts.isStringLiteralLike(node.initializer.arguments[0]) &&
        node.initializer.arguments[0].text === "node:test") {
      const declaration = node;
      const runner = "node-test";
      if (ts.isIdentifier(node.name)) {
        bindings.set(node.name.text, runner);
        namespaceBindings.add(node.name.text);
        rememberBinding(node.name.text, declaration);
      } else if (ts.isObjectBindingPattern(node.name)) {
        for (const element of node.name.elements) {
          if (!ts.isIdentifier(element.name)) continue;
          const importedName = element.propertyName
            ? ts.isIdentifier(element.propertyName) || ts.isStringLiteralLike(element.propertyName)
              ? element.propertyName.text : element.propertyName.getText(sourceFile)
            : element.name.text;
          if (!["test", "it", "describe", "suite"].includes(importedName)) continue;
          bindings.set(element.name.text, runner);
          if (["describe", "suite"].includes(importedName)) suiteBindings.add(element.name.text);
          rememberBinding(element.name.text, declaration);
        }
      }
    }
    ts.forEachChild(node, visitRequireBindings);
  };
  visitRequireBindings(sourceFile);
  if (!bindings.size) return null;
  const suiteCallback = (node: ts.Node) => {
    const call = node.parent;
    if (!ts.isCallExpression(call) || !call.arguments.some((argument) => argument === node)) return false;
    let expression = call.expression;
    let namespaceMember = null;
    while (ts.isPropertyAccessExpression(expression)) {
      namespaceMember = expression.name.text;
      expression = expression.expression;
    }
    if (!ts.isIdentifier(expression)) return false;
    const binding = expression.text;
    if (shadowsBinding(expression, binding)) return false;
    if (suiteBindings.has(binding)) return true;
    return namespaceBindings.has(binding) && ["describe", "suite"].includes(namespaceMember ?? "");
  };
  const executesDuringSuiteRegistration = (node: ts.Node) => {
    let current = node.parent;
    while (current) {
      if (ts.isFunctionLike(current) && !suiteCallback(current)) return false;
      current = current.parent;
    }
    return true;
  };
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : null;
      const methodReceiver = ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)
        ? callee.expression.text : null;
      const directBinding = name && bindings.has(name) && !shadowsBinding(callee, name);
      const methodBinding = name && methodReceiver && ts.isPropertyAccessExpression(callee) && bindings.has(methodReceiver) && !shadowsBinding(callee.expression, methodReceiver) && TEST_REGISTRATION_METHODS.has(name);
      if (directBinding || methodBinding) {
        found = true;
        runner = bindings.get(name ?? "") ?? bindings.get(methodReceiver ?? "");
        if (executesDuringSuiteRegistration(node)) topLevel = true;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found && runner ? { runner, topLevel } : null;
}

function defaultRole(root: string, file: string, ownerRoot: string | null, sourceRoot: string | undefined, testRoot: string | undefined, detectedTest: boolean, discoveredTest: boolean, namedCandidate: boolean, assignedTest: boolean) {
  const segments = file.split("/");
  const lower = file.toLowerCase();
  if (segments.some((part) => VENDOR_DIRECTORIES.has(part.toLowerCase())) ||
      segments.some((_, index) => isVirtualEnvironmentDirectory(root, segments.slice(0, index + 1).join("/")))) return ["vendor", "path-segment"];
  if (segments.some((part) => ["fixtures", "fixture"].includes(part.toLowerCase())) || /\.fixture\.[cm]?[jt]sx?$/i.test(file)) return ["fixture", "path-or-name"];
  if (/\.snap$/.test(lower) || segments.includes("__snapshots__")) return ["snapshot", "snapshot-path"];
  const ownerRelative = ownerRoot ? path.posix.relative(ownerRoot, file) : file;
  if (OWNER_OUTPUT_DIRECTORIES.has(ownerRelative.split("/")[0]?.toLowerCase()) ||
      segments.slice(0, -1).some((part) => GENERATED_CACHE_DIRECTORIES.has(part.toLowerCase())) ||
      /\.generated\./i.test(file)) return ["generated", "path-or-name"];
  if (segments.some((part) => part.toLowerCase() === "support")) {
    if (detectedTest || discoveredTest || namedCandidate && assignedTest) return ["test", detectedTest ? "runner-api" : assignedTest ? "assigned-support-test" : "runner-discovery"];
    if (testRoot || !sourceRoot) return ["support", "path-segment"];
  }
  if (detectedTest || discoveredTest) return ["test", detectedTest ? "runner-api" : "runner-discovery"];
  if (/^(?:vitest|playwright|jest|eslint|tsconfig|vite)\.config\./i.test(path.posix.basename(file))) return ["setup", "recognized-config-name"];
  if (testRoot && (file === testRoot || file.startsWith(`${testRoot}/`)) &&
      /(?:^|\/)(?:setup|global-setup|global-teardown)\.[cm]?[jt]sx?$/i.test(file)) return ["setup", "recognized-config-name"];
  if (testRoot && (file === testRoot || file.startsWith(`${testRoot}/`)) && namedCandidate) return ["test", "test-name"];
  if (assignedTest) return ["unclassified-candidate", "suite-selector"];
  if (testRoot && (file === testRoot || file.startsWith(`${testRoot}/`))) return ["support", "test-root"];
  if (namedCandidate || discoveredTest) return ["unclassified-candidate", discoveredTest ? "runner-discovery" : "test-name"];
  return ["production", "default"];
}

const inside = (parent: string, child: string) => parent === "." || parent === child || child.startsWith(`${parent}/`);

function isVirtualEnvironmentDirectory(root: string, relative: string) {
  const name = relative.split("/").at(-1)?.toLowerCase() ?? "";
  if (VIRTUAL_ENV_DIRECTORIES.has(name)) return true;
  if (!MARKED_VIRTUAL_ENV_DIRECTORIES.has(name)) return false;
  try {
    const marker = fs.lstatSync(path.join(root, ...relative.split("/"), "pyvenv.cfg"));
    return marker.isFile() && !marker.isSymbolicLink();
  } catch { return false; }
}

function excludedDirectoryRole(root: string, relative: string, owners: Owners, ignorePatterns: readonly string[]) {
  const segments = relative.split("/");
  if (segments.some((part) => VENDOR_DIRECTORIES.has(part.toLowerCase())) || isVirtualEnvironmentDirectory(root, relative)) return "vendor";
  if (segments.some((part) => GENERATED_CACHE_DIRECTORIES.has(part.toLowerCase()))) return "generated";
  const ownerRoot = ownerRootFor(relative, owners);
  const ownerRelative = ownerRoot ? path.posix.relative(ownerRoot, relative) : relative;
  if (OWNER_OUTPUT_DIRECTORIES.has(ownerRelative.split("/")[0]?.toLowerCase())) return "generated";
  if (isIgnoredPath(relative, ignorePatterns)) return "ignored";
  return null;
}

function matcher(pattern: string, cache: Map<string, Minimatch>) {
  let compiled = cache.get(pattern);
  if (!compiled) {
    compiled = new Minimatch(pattern, { dot: true });
    cache.set(pattern, compiled);
  }
  return compiled;
}

function compileSuites(suites: Suites, cache: Map<string, Minimatch>) {
  return suites.map((suite) => ({
    suite,
    include: (suite?.files?.include ?? []).map((pattern) => matcher(pattern, cache)),
    exclude: (suite?.files?.exclude ?? []).map((pattern) => matcher(pattern, cache)),
    // A literal path ending in /** excludes the entire subtree. Other patterns
    // still apply to each candidate through the normal matcher.
    excludedTrees: (suite?.files?.exclude ?? []).filter((pattern) => /^[\w.@/-]+\/\*\*$/.test(pattern))
      .map((pattern) => pattern.slice(0, -3)),
  }));
}

function matchesAny(file: string, matchers: Minimatch[]) {
  return matchers.some((compiled) => compiled.match(file));
}

function pathIsInSelector(file: string, suites: Selectors) {
  return suites.some(({ include, exclude }) => matchesAny(file, include) && !matchesAny(file, exclude));
}

function suitesBelow(directory: string, suites: Selectors) {
  return suites.filter(({ include, excludedTrees }) => !excludedTrees.some((tree) => inside(tree, directory)) &&
    include.some((pattern) => pattern.match(directory, true)));
}

function readDirectory(root: string, relative: string, issues: Issue[]) {
  try { return fs.readdirSync(path.join(root, relative), { withFileTypes: true }); }
  catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) issues.push({ code: "inventory-read-error", path: relative, message: error instanceof Error ? error.message : String(error) });
    return [];
  }
}

// Probe only directory entries, never read payload files or follow symlinks.
function selectsBoundaryFiles(root: string, directory: string, suites: Selectors, issues: Issue[]): boolean {
  return suites.length > 0 && readDirectory(root, directory, issues).some((entry) => {
    const child = `${directory}/${entry.name}`;
    if (entry.isDirectory()) return selectsBoundaryFiles(root, child, suitesBelow(child, suites), issues);
    return (entry.isFile() || entry.isSymbolicLink()) && pathIsInSelector(child, suites);
  });
}

function ownerSourceRootFor(file: string, owners: Owners, roots: Roots = ownerRootIndex(owners)) {
  const owner = indexedDeepestOwner(file, roots);
  if (!owner || owner.management !== "managed") return null;
  return (owner.sourceRoots ?? []).map((sourceRoot) => ({ owner, root: ownerRootPath(owner, sourceRoot) }))
    .filter(({ root }) => inside(root, file)).sort((left, right) => right.root.length - left.root.length)[0] ?? null;
}

function ownerTestRootFor(file: string, owners: Owners, roots: Roots = ownerRootIndex(owners)) {
  const owner = indexedDeepestOwner(file, roots);
  if (!owner || owner.management !== "managed") return null;
  const root = ownerRootPath(owner, owner.testRoot ?? "tests");
  return inside(root, file) ? { owner, root } : null;
}

function ownerRootIndex(owners: Owners) {
  const roots: Roots = new Map();
  for (const owner of owners) {
    const root = ownerRootPath(owner, ".");
    if (!roots.has(root)) roots.set(root, []);
    roots.get(root)!.push(owner);
  }
  return roots;
}

function indexedDeepestOwner(file: string, roots: Roots) {
  const segments = file.split("/");
  let ownersAtRoot = roots.get(".");
  let root = "";
  for (const segment of segments) {
    root = root ? `${root}/${segment}` : segment;
    if (roots.has(root)) ownersAtRoot = roots.get(root);
  }
  return ownersAtRoot?.length === 1 ? ownersAtRoot[0] : null;
}

function declaredScopeIntersects(directory: string, owners: Owners) {
  return owners.some((owner) => owner.management === "managed" &&
    [...(owner.sourceRoots ?? []).map((sourceRoot) => ownerRootPath(owner, sourceRoot)),
      ownerRootPath(owner, owner.testRoot ?? "tests")]
      .some((scope) => inside(directory, scope) || inside(scope, directory)));
}

function testingScopeOverridesIgnore(file: string, owners: Owners, suites: Suites, requiredPaths: readonly string[], ownerRoots = ownerRootIndex(owners), compiledSuites = compileSuites(suites, new Map())) {
  if (ownerSourceRootFor(file, owners, ownerRoots)) return true;
  const selectedOwner = ownerTestRootFor(file, owners, ownerRoots);
  if (!selectedOwner || selectedOwner.owner.management !== "managed") return false;
  if (requiredPaths.includes(file)) return true;
  return compiledSuites.some(({ suite, include, exclude }) => suite?.owner === selectedOwner.owner.owner &&
    matchesAny(file, include) && !matchesAny(file, exclude));
}

function configuredIgnoreApplies(file: string, options: WalkOptions) {
  return isIgnoredPath(file, options.ignorePatterns ?? []) &&
    !testingScopeOverridesIgnore(file, options.owners ?? [], options.suites ?? [], options.requiredPaths ?? [], options.ownerRoots, options.compiledSuites);
}

function walk(root: string, relative: string, records: InventoryRecord[], issues: Issue[], options: WalkOptions) {
  const names = new Map<string, string>();
  for (const entry of readDirectory(root, relative, issues)) {
    const key = entry.name.toLocaleLowerCase("en-US");
    const previous = names.get(key);
    if (previous && previous !== entry.name) issues.push({ code: "case-collision", path: relative || ".", names: [previous, entry.name].sort() });
    else names.set(key, entry.name);
    const child = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) {
      issues.push({ code: "symbolic-link", path: child });
      records.push({ path: child, role: "unknown", roleOrigin: "symbolic-link", symlink: true, language: sourceLanguage(child), executable: false, candidate: false, recognition: "unavailable" });
    } else if (entry.isDirectory()) {
      const requiredBelow = options.requiredPaths.some((file) => inside(child, file));
      const selection = options.selection?.classify(child, { directory: true, required: requiredBelow });
      const mayTraverse = options.selection?.mayTraverse(child) ?? true;
      const boundaryRole = excludedDirectoryRole(root, child, options.owners, options.ignorePatterns);
      const cacheBoundary = child.split("/").some((part) => GENERATED_CACHE_DIRECTORIES.has(part.toLowerCase()));
      if (selection && !selection.visible && !mayTraverse) {
        if (boundaryRole === "vendor" || cacheBoundary) {
          const candidates = suitesBelow(child, options.compiledSuites);
          if (selectsBoundaryFiles(root, child, candidates, issues)) {
            issues.push({ code: "inventory-boundary-selector", path: child, role: boundaryRole ?? "generated", source: "suite-declaration" });
          }
          records.push({ path: child, role: boundaryRole ?? "generated", roleOrigin: "excluded-directory" });
        } else {
          records.push({ path: child, role: "ignored", roleOrigin: "repository-selection", ignoredByConfiguration: true });
        }
        continue;
      }
      if (!boundaryRole) {
        walk(root, child, records, issues, options);
        continue;
      }
      const candidates = suitesBelow(child, options.compiledSuites);
      const hardBoundary = boundaryRole === "vendor" || cacheBoundary;
      const generatedOutput = boundaryRole === "generated" && !cacheBoundary;
      const selectsPayload = (hardBoundary || generatedOutput) && selectsBoundaryFiles(root, child, candidates, issues);
      const declaredScope = declaredScopeIntersects(child, options.owners ?? []);
      const pruneIgnored = boundaryRole === "ignored" && !requiredBelow && !candidates.length && !declaredScope;
      const pruneGenerated = generatedOutput && (requiredBelow || selectsPayload ||
        isIgnoredPath(child, options.ignorePatterns ?? []) && !declaredScope);
      if (hardBoundary || pruneIgnored || pruneGenerated) {
        records.push({ path: child, role: boundaryRole, roleOrigin: "excluded-directory" });
        if (selectsPayload) {
          issues.push({ code: "inventory-boundary-selector", path: child, role: boundaryRole, source: "suite-declaration" });
        }
      } else walk(root, child, records, issues, options);
    } else if (entry.isFile()) {
      const explicitlySelected = options.requiredPaths.includes(child);
      const repositoryVisible = options.selection?.classify(child, { required: explicitlySelected }).visible ?? true;
      const ignored = configuredIgnoreApplies(child, options);
      const selected = options.requiredPaths?.includes(child) || pathIsInSelector(child, options.compiledSuites);
      const insideDeclaredTestRoot = Boolean(ownerTestRootFor(child, options.owners ?? [], options.ownerRoots));
      if (repositoryVisible && (!ignored || selected || insideDeclaredTestRoot) || explicitlySelected) records.push({ path: child, stat: { size: (entry as fs.Dirent & { size?: number }).size },
        ...(insideDeclaredTestRoot ? { inventorySource: "declared-test-root" } : {}), ...(ignored ? { ignoredByConfiguration: true } : {}) });
    }
  }
}

function ownerRootPath(owner: Owner, declaredPath: string) {
  const ownerRoot = normalizePath(owner.root ?? ".");
  const value = normalizePath(declaredPath);
  if (ownerRoot === "." || value === ownerRoot || value.startsWith(`${ownerRoot}/`)) return value;
  return path.posix.join(ownerRoot, value);
}

function sourceRootFor(file: string, owners: Owners) {
  return owners.flatMap((owner) => (owner.sourceRoots ?? []).map((sourceRoot) => ({
    owner: owner.owner ?? owner.id, root: ownerRootPath(owner, sourceRoot),
  }))).filter(({ root }) => inside(root, file)).sort((a, b) => b.root.length - a.root.length)[0] ?? null;
}

function testRootFor(file: string, owners: Owners, roots: Roots = ownerRootIndex(owners)) {
  const owner = indexedDeepestOwner(file, roots);
  if (!owner) return null;
  const root = ownerRootPath(owner, owner.testRoot ?? "tests");
  return inside(root, file) ? { owner: owner.owner ?? owner.id, root } : null;
}

function ownerRootFor(file: string, owners: Owners, roots: Roots = ownerRootIndex(owners)) {
  const segments = file.split("/");
  let found = null;
  let current = "";
  for (const segment of segments) {
    current = current ? `${current}/${segment}` : segment;
    if (roots.has(current)) found = current;
  }
  return found;
}

function normalizeInputPath(file: unknown, absoluteRoot: string) {
  if (typeof file !== "string" || file.trim() === "") return null;
  const relative = path.isAbsolute(file) ? path.relative(absoluteRoot, file) : file.replaceAll("\\", "/");
  return path.posix.normalize(relative).replace(/^\.\//, "");
}

function safeRepositoryRelativePath(relative: string) {
  return relative !== "" && relative !== "." && !path.posix.isAbsolute(relative) &&
    relative !== ".." && !relative.startsWith("../") && !/^[A-Za-z]:\//.test(relative);
}

function inputPathIssue(source: string, state: "outside" | "missing" | "not-file", relative: string) {
  const prefix = source === "runner-discovery" ? "discovery" : source === "suite-declaration" ? "assignment" : "inventory-path";
  if (state === "outside") return { code: `${prefix}-outside-repository`, path: relative };
  if (state === "missing") return { code: `${prefix}-path-missing`, path: relative };
  return { code: `${prefix}-path-not-file`, path: relative };
}

function inspectRepositoryFile(root: string, relative: string, source: string, issues: Issue[]) {
  if (!relative || relative === "." || path.posix.isAbsolute(relative) || relative === ".." ||
      relative.startsWith("../") || /^[A-Za-z]:\//.test(relative)) {
    issues.push(inputPathIssue(source, "outside", relative));
    return { state: "outside" };
  }

  const segments = relative.split("/");
  let current = root;
  for (const [index, segment] of segments.entries()) {
    current = path.join(current, segment);
    let stat;
    try { stat = fs.lstatSync(current); }
    catch (error) {
      if (error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR")) {
        issues.push(inputPathIssue(source, "missing", relative));
        return { state: "missing" };
      }
      issues.push({ code: "inventory-read-error", path: relative, message: error instanceof Error ? error.message : String(error) });
      return { state: "unavailable" };
    }
    const final = index === segments.length - 1;
    if (stat.isSymbolicLink()) {
      if (final) issues.push({ code: "symbolic-link", path: relative });
      else issues.push({ code: "symbolic-link-parent", path: relative, parent: segments.slice(0, index + 1).join("/") });
      return { state: final ? "symlink" : "symlink-parent" };
    }
    if (!final && !stat.isDirectory()) {
      issues.push(inputPathIssue(source, "not-file", relative));
      return { state: "not-file" };
    }
    if (final) {
      if (!stat.isFile()) {
        issues.push(inputPathIssue(source, "not-file", relative));
        return { state: "not-file" };
      }
      return { state: "file", stat };
    }
  }
  return { state: "not-file" };
}

function inspectDeclaredSourceRoot(root: string, relative: string, owner: string, variant: string, expectedKind: string | undefined, generated: boolean, issues: Issue[]) {
  if (typeof relative !== "string" || !relative || path.posix.isAbsolute(relative) || relative === ".." ||
      relative.startsWith("../") || /^[A-Za-z]:\//.test(relative)) {
    issues.push({ code: "source-root-path-invalid", path: relative, owner, variant });
    return { owner, path: relative, variant, expectedKind: expectedKind ?? "file-or-directory", actualKind: "unknown", status: "unknown", generated };
  }
  const expected = expectedKind ?? "file-or-directory";
  if (relative === ".") return { owner, path: relative, variant, expectedKind: expected, actualKind: "directory",
    status: expected === "file" ? "wrong-kind" : "present", generated };
  let current = root;
  const segments = relative.split("/");
  for (const [index, segment] of segments.entries()) {
    current = path.join(current, segment);
    let stat;
    try { stat = fs.lstatSync(current); }
    catch (error) {
      if (error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR")) {
        return { owner, path: relative, variant, expectedKind: expected, actualKind: "missing", status: generated ? "unknown" : "absent", generated };
      }
      issues.push({ code: "source-root-read-error", path: relative, owner, variant, message: error instanceof Error ? error.message : String(error) });
      return { owner, path: relative, variant, expectedKind: expected, actualKind: "unknown", status: "unknown", generated };
    }
    if (stat.isSymbolicLink()) {
      issues.push({ code: "source-root-symbolic-link", path: relative, owner, variant });
      return { owner, path: relative, variant, expectedKind: expected, actualKind: "unknown", status: "unknown", generated };
    }
    const final = index === segments.length - 1;
    if (!final && !stat.isDirectory()) {
      return { owner, path: relative, variant, expectedKind: expected, actualKind: "blocked-by-file", status: "wrong-kind", generated };
    }
    if (final) {
      const actualKind = stat.isDirectory() ? "directory" : stat.isFile() ? "file" : "other";
      const expectedMatch = expected === "file-or-directory" ? ["file", "directory"].includes(actualKind) : actualKind === expected;
      return { owner, path: relative, variant, expectedKind: expected, actualKind,
        status: expectedMatch ? "present" : "wrong-kind", generated };
    }
  }
  return { owner, path: relative, variant, expectedKind: expected, actualKind: "unknown", status: "unknown", generated };
}

function collectSourceRootFacts(root: string, owners: Owners, suites: Suites, issues: Issue[]) {
  const facts = [];
  for (const owner of owners) {
    if (owner.management !== "managed" || !suites.some((suite) => suite.owner === owner.owner)) continue;
    const variants = [...new Set(suites.filter((suite) => suite.owner === owner.owner)
      .flatMap((suite) => (suite.variants ?? []).map(({ id }) => id)))];
    for (const sourceRoot of owner.sourceRoots ?? []) {
      const sourceRootKey = path.posix.relative(owner.root, sourceRoot) || ".";
      const selectedVariants = owner.sourceRootVariants?.[sourceRootKey] ?? variants;
      const generated = owner.generatedSourceRoots?.includes(sourceRootKey) === true;
      for (const variant of selectedVariants.length ? selectedVariants : ["default"]) {
        facts.push(inspectDeclaredSourceRoot(root, sourceRoot, owner.owner, variant,
          owner.sourceRootKinds?.[sourceRootKey], generated, issues));
      }
    }
  }
  return facts;
}

function validTestSyntaxFacts(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const facts = value as Partial<SyntaxFacts>;
  return Boolean((facts.runnerFacts === null || typeof facts.runnerFacts?.runner === "string" && typeof facts.runnerFacts.topLevel === "boolean") &&
    (Array.isArray(facts.scenario?.blocks) && Array.isArray(facts.scenario.issues) &&
      (facts.scenario.facts?.headerCount === 0 || facts.scenario.fields && facts.scenario.facts?.declared && facts.scenario.blocks[0]?.facts?.declared)));
}

function localImportFingerprint(root: string, filename: string, cache: DependencyCache) {
  const inputs = new Map<string, string>();
  function visit(file: string) {
    if (inputs.has(file)) return;
    if (!cache.has(file)) {
      let source;
      try { source = fs.readFileSync(file, "utf8"); } catch { return; }
      const fingerprint = createHash("sha256").update(source).digest("hex");
      const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false);
      const targets = [];
      for (const statement of ast.statements) {
        if (ts.isImportDeclaration(statement) && statement.importClause?.isTypeOnly ||
            ts.isExportDeclaration(statement) && statement.isTypeOnly) continue;
        const specifier = (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) && statement.moduleSpecifier;
        if (!specifier || !ts.isStringLiteral(specifier)) continue;
        const target = resolveLocalScript(root, file, specifier.text);
        if (target) targets.push(target);
      }
      cache.set(file, { fingerprint, targets });
    }
    const { fingerprint, targets } = cache.get(file)!;
    inputs.set(file, fingerprint);
    for (const target of targets) visit(target);
  }
  visit(filename);
  return createHash("sha256").update(JSON.stringify([...inputs].sort().map(([file, fingerprint]) =>
    [path.relative(root, file), fingerprint]))).digest("hex");
}

function testSyntaxFacts(root: string, file: string, language: string, cache: SyntaxCache, moduleCache: ModuleCache, dependencyCache: DependencyCache): SyntaxFacts & { parseError?: string | number } {
  try {
    const source = fs.readFileSync(path.resolve(root, file), "utf8");
    const filename = path.resolve(root, file);
    const dependencyFingerprint = language === "javascript" ? localImportFingerprint(root, filename, dependencyCache) : "";
    const { key, facts } = cache.get({ relativePath: file, scriptKind: `${language}:${dependencyFingerprint}`, source });
    if (facts) return { runnerFacts: facts.runnerFacts, scenario: structuredClone(facts.scenario) };
    const ast = language === "javascript" ? ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true,
      file.endsWith(".tsx") || file.endsWith(".jsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS) : null;
    const observed = { runnerFacts: ast ? recognizedTestRunner(ast, { root, filename, moduleCache }) : null,
      scenario: /@(?:scenario|targets|flow|expect|covers)/.test(source)
        ? parseScenarioHeader(source, { file, language, sourceFile: ast }) : emptyScenarioHeader() };
    const parseError = ast && parseDiagnostics(ast).length;
    if (parseError) return { ...observed, parseError };
    cache.set(key, observed);
    return observed;
  } catch (error) {
    return { runnerFacts: null, scenario: null, parseError: error instanceof Error ? error.message : String(error) };
  }
}

interface TestingInventory {
  files: InventoryFile[];
  issues: Issue[];
  sourceRoots: { owner: string; path: string; variant: string; expectedKind: string; actualKind: string; status: string; generated: boolean }[];
  capabilities: {
    javascriptAst: { status: string; parser: string };
    pythonAst: { status: string };
    csharpAst: { status: string };
    runnerDiscovery: string;
  };
  selection?: RepositorySelection["summary"];
  syntaxCache: SyntaxCache["stats"];
}

/** Inventory the working tree, including untracked files, inside one shared test boundary. */
export function collectTestingInventoryWith(useCreateFileFactsCache: typeof createFileFactsCache, { root, owners = [], suites = [], discoveredFiles = [], assignedTestFiles = [], filePaths = null, ignorePatterns = [], selection: providedSelection, selectionSummary, selectionAlreadyApplied = false, cacheDirectory, observeScript, scriptDependencies }: InventoryOptions): TestingInventory {
  if (!root) throw new TypeError("collectTestingInventory requires a repository root.");
  const absoluteRoot = path.resolve(root);
  const records: InventoryRecord[] = [];
  const issues: Issue[] = [];
  const cache = useCreateFileFactsCache<SyntaxFacts>({ root: absoluteRoot, ...(cacheDirectory ? { cacheDirectory } : {}), kind: "test-syntax",
    recognizerDigest, typescriptVersion: ts.version, validateFacts: validTestSyntaxFacts });
  const moduleCache: ModuleCache = new Map();
  const dependencyCache: DependencyCache = scriptDependencies ?? new Map();
  // A context belongs to this inventory call: repeated suites and files reuse
  // compiled Minimatch instances without retaining repository state globally.
  const globCache = new Map<string, Minimatch>();
  const compiledSuites = compileSuites(suites, globCache);
  const compiledBySuite = new Map(compiledSuites.map((entry) => [entry.suite, entry]));
  const ownerRoots = ownerRootIndex(owners);
  const normalizeInputs = (values: readonly string[], source: string) => new Set(values.flatMap((file) => {
    const relative = normalizeInputPath(file, absoluteRoot);
    if (relative === null) {
      issues.push({ code: `${source}-path-invalid`, path: typeof file === "string" ? file : null });
      return [];
    }
    return [relative];
  }));
  const discovered = normalizeInputs(discoveredFiles, "discovery");
  const assigned = normalizeInputs(assignedTestFiles, "assignment");
  // Literal suite includes are explicit input declarations. Globs remain subject
  // to repository selection so a broad selector cannot reopen ignored trees.
  for (const suite of suites) for (const pattern of suite?.files?.include ?? []) {
    if (/[*?\[]/.test(pattern)) continue;
    const literal = normalizeInputPath(pattern, absoluteRoot);
    if (literal !== null && !compiledBySuite.get(suite)?.exclude.some((matcher) => matcher.match(literal))) assigned.add(literal);
  }
  const requiredPaths = [...new Set([...discovered, ...assigned])];
  const selectionRequiredPaths = requiredPaths.filter(safeRepositoryRelativePath);
  const selection = providedSelection ?? (selectionAlreadyApplied ? undefined : observeRepositorySelection(absoluteRoot, { requiredPaths: selectionRequiredPaths }));
  if (Array.isArray(filePaths)) {
    for (const input of filePaths) {
      const filename = normalizeInputPath(input, absoluteRoot);
      if (filename === null) {
        issues.push({ code: "inventory-path-invalid", path: typeof input === "string" ? input : null });
        continue;
      }
      const inspected = inspectRepositoryFile(absoluteRoot, filename, "file-inventory", issues);
      if (inspected.state === "symlink") records.push({ path: filename, role: "unknown", roleOrigin: "symbolic-link",
        symlink: true, language: sourceLanguage(filename), executable: false, candidate: false, recognition: "unavailable" });
      if (inspected.state !== "file") continue;
      const required = requiredPaths.includes(filename);
      if (selection && !selectionAlreadyApplied && safeRepositoryRelativePath(filename) &&
          !selection.classify(filename, { required }).visible && !required) continue;
      records.push({ path: filename, stat: { size: inspected.stat!.size },
        ...(configuredIgnoreApplies(filename, { owners, suites, compiledSuites, ownerRoots, ignorePatterns, requiredPaths }) ? { ignoredByConfiguration: true } : {}) });
    }
  } else walk(absoluteRoot, "", records, issues, { owners, suites, compiledSuites, ownerRoots, ignorePatterns, requiredPaths, selection });
  const suiteAssignments = new Map<string, string[]>();
  for (const suite of suites) {
    if (!suite?.files?.include || typeof suite.cwd !== "string") continue;
    for (const record of records) {
      if (!record.stat) continue;
      const compiled = compiledBySuite.get(suite)!;
      if (matchesAny(record.path, compiled.include) && !matchesAny(record.path, compiled.exclude)) {
        assigned.add(record.path);
        if (!suiteAssignments.has(record.path)) suiteAssignments.set(record.path, []);
        suiteAssignments.get(record.path)!.push(suite.id);
      }
    }
  }
  const explicitByPath = new Map([...discovered].map((file) => [file, "runner-discovery"]));
  for (const file of assigned) if (!explicitByPath.has(file)) explicitByPath.set(file, "suite-declaration");
  const explicitPaths = [...explicitByPath];
  for (const [file, source] of explicitPaths) {
    if (records.some((record) => record.path === file && (record.stat || record.symlink))) continue;
    const inspected = inspectRepositoryFile(absoluteRoot, file, source, issues);
    if (inspected.state === "file") records.push({ path: file, stat: { size: inspected.stat!.size },
      ...(configuredIgnoreApplies(file, { owners, suites, compiledSuites, ownerRoots, ignorePatterns, requiredPaths }) ? { ignoredByConfiguration: true } : {}) });
    else if (inspected.state === "symlink") records.push({ path: file, role: "unknown", roleOrigin: "symbolic-link",
      symlink: true, language: sourceLanguage(file), executable: false, candidate: true,
      ...(source === "runner-discovery" ? { discovered: true, recognition: "runner-discovery" } : {}) });
  }
  const explicit = new Set([...discovered, ...assigned]);
  const ignoreOptions = { owners, suites, compiledSuites, ownerRoots, ignorePatterns, requiredPaths: [...explicit] };
  const selectedRecords = records.filter((record) => !record.stat || !configuredIgnoreApplies(record.path, ignoreOptions) ||
    explicit.has(record.path) || suiteAssignments.has(record.path) || record.inventorySource === "declared-test-root" ||
    ownerTestRootFor(record.path, owners, ownerRoots));
  const files: InventoryFile[] = [];
  for (const record of selectedRecords) {
    if (!record.stat) { files.push(record); continue; }
    const file = record.path;
    const language = sourceLanguage(file);
    const { candidate: namedCandidate, level } = testNameFacts(file, language);
    const { runnerFacts, scenario, parseError } = ["javascript", "python", "csharp"].includes(language)
      ? testSyntaxFacts(absoluteRoot, file, language, cache, moduleCache, dependencyCache) : { runnerFacts: null, scenario: null };
    const discoveredTest = discovered.has(file);
    const assignedTest = assigned.has(file);
    const inferredRunner = runnerFacts?.runner ?? null;
    const astTest = runnerFacts?.topLevel === true;
    const recognizedCandidate = namedCandidate || astTest || discoveredTest || assignedTest;
    const ownerRoot = ownerRootFor(file, owners, ownerRoots);
    const sourceRoot = sourceRootFor(file, owners);
    const testRoot = testRootFor(file, owners, ownerRoots);
    const [baseRole, baseRoleOrigin] = defaultRole(absoluteRoot, file, ownerRoot, sourceRoot?.root, testRoot?.root, astTest, discoveredTest, namedCandidate, assignedTest);
    const ignoredByConfiguration = configuredIgnoreApplies(file, ignoreOptions);
    const selectedByDeclaration = discoveredTest || assignedTest;
    const role = ignoredByConfiguration && selectedByDeclaration && !["fixture", "vendor", "generated", "snapshot"].includes(baseRole)
      ? "ignored" : baseRole;
    const roleOrigin = role === "ignored" ? "configured-ignore" : baseRoleOrigin;
    const payload = ["fixture", "vendor", "generated", "snapshot", "ignored"].includes(role);
    const candidate = recognizedCandidate && role !== "generated" && (role !== "support" || discoveredTest || namedCandidate);
    const discoveryConflict = payload && (discoveredTest || assignedTest);
    if (discoveryConflict) issues.push({ code: "payload-discovery-conflict", path: file, role,
      source: discoveredTest ? "runner-discovery" : "suite-declaration" });
    const activeSupportTest = role === "test" && ["discovered-support-test", "assigned-support-test", "runner-api", "runner-discovery"].includes(roleOrigin);
    const active = candidate && !payload && (role !== "support" || activeSupportTest) && role !== "setup";
    const ownerMatch = testRoot ?? sourceRoot;
    const result = {
      path: file, role, roleOrigin, owner: ownerMatch?.owner ?? null,
      sourceRoot: sourceRoot?.root ?? null,
      testRoot: testRoot?.root ?? null,
      language, level: level ?? null, executable: Boolean(active), candidate: Boolean(candidate),
      recognition: discoveredTest ? "runner-discovery" : astTest ? "recognized-api" : runnerFacts ? "deferred-registration" : namedCandidate ? "legacy-name" : assignedTest ? "suite-selector" : "none",
      ...(suiteAssignments.has(file) ? { assignedSuites: [...suiteAssignments.get(file)!].sort() } : {}),
      ...(testRoot ? { inventorySource: "declared-test-root" } : {}),
      ...(candidate && !suiteAssignments.has(file) ? { suiteSelectionReason: "no-declared-suite-selector-matches" } : {}),
      ...(inferredRunner ? { runner: inferredRunner } : {}),
      ...(discoveredTest ? { discovered: true } : {}),
      ...(ignoredByConfiguration ? { ignoredByConfiguration: true, ...(role !== baseRole ? { ignoredRole: baseRole } : {}) } : {}),
      ...(scenario ? { scenario } : {}),
      ...(parseError ? { parseError } : {}),
      ...(discoveryConflict ? { discoveryConflict: true } : {}),
      ...(language === "unknown" && candidate ? { limitations: ["test-language-parser-unavailable"] } : {}),
    };
    files.push(result);
  }
  const orderedFiles = files.sort((a, b) => a.path.localeCompare(b.path));
  const filesByScenarioId = new Map<string, InventoryFile[]>();
  for (const file of orderedFiles) {
    if (file.executable !== true || !file.scenario?.facts?.declared?.scenarioId) continue;
    const id = file.scenario.fields!["scenario-id"];
    if (!filesByScenarioId.has(id)) filesByScenarioId.set(id, []);
    filesByScenarioId.get(id)!.push(file);
  }
  for (const [id, occurrences] of filesByScenarioId) {
    const first = occurrences[0].path;
    for (const [index, file] of occurrences.entries()) {
      const unique = occurrences.length === 1;
      file.scenario!.facts.declared!.scenarioIdUnique = unique;
      file.scenario!.blocks[0].facts.declared.scenarioIdUnique = unique;
      if (index > 0) issues.push({ code: "duplicate-scenario-id", path: file.path, id, first });
    }
  }
  const observedSelectionSummary = selectionSummary ?? selection?.summary;
  const inventory = { files: orderedFiles, issues, sourceRoots: collectSourceRootFacts(absoluteRoot, owners, suites, issues), capabilities: {
    javascriptAst: { status: "observed", parser: `typescript@${ts.version}` },
    pythonAst: { status: "unavailable" }, csharpAst: { status: "unavailable" },
    runnerDiscovery: discoveredFiles.length ? "observed" : "not-provided",
  }, ...(observedSelectionSummary ? { selection: observedSelectionSummary } : {}) };
  if (observeScript) {
    for (const [filename, { fingerprint }] of dependencyCache) observeScript(filename, fingerprint);
  }
  Object.defineProperty(inventory, "syntaxCache", { value: cache.stats });
  return inventory as typeof inventory & { syntaxCache: typeof cache.stats };
}

export const collectTestingInventory = collectTestingInventoryWith.bind(undefined, createFileFactsCache);
