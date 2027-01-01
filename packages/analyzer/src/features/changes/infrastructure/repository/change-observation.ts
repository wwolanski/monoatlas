import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";

import { seedRuntimeCatalog } from "#src/features/architecture/catalogs.js";
import type { PathState } from "#src/features/changes/infrastructure/repository/change-observation.types.js";
import { observeRepositoryPath } from "#src/features/repository/index.js";
import { createResolverContext } from "#src/features/repository/resolver.js";
import { observeRepositorySelection } from "#src/features/repository/selection.js";
import {
  isStylesheet, observeStyleInventory, parseStyleFacts, parseStyleHtmlImports, parseStyleScriptImports,
  resolveStyleImport,
} from "#src/features/repository/styles.js";
import {
  observePortAdapterRelations, publicEntrypointsForSettings, resolveModuleSpecifier,
} from "#src/features/repository/typescript.js";
import { getRuleControl } from "#src/features/rules/controls.js";

interface Literal {
  specifier: string; position: number; end: number; syntax: string;
  literalSyntax: string; sourceKind: string; referenceKind: string;
}
interface Dependency extends Partial<Literal> {
  path: string; status: string; target: string | null; automatic: boolean;
}
interface Limitation { code: string; path?: string; message?: string; position?: number; specifier?: string }
type Settings = Parameters<typeof observePortAdapterRelations>[0]["config"] & Omit<Parameters<typeof observeStyleInventory>[0], "root"> & {
  paths: { source: string; packages: string; tests: string };
  alias?: string; rules: Parameters<typeof getRuleControl>[0];
  tooling?: { respectGitignore?: boolean; ignores?: readonly string[] };
  testing?: { roots?: readonly { path: string; ownership: string }[] };
}
interface Comparison {
  scope: { path: string }; requirements: readonly { path: string; requirement?: string }[];
  boundaries: readonly { path: string }[]; contractTransition?: { id: string }; portTransition?: unknown;
}

export const contentFingerprint = (value: string | Uint8Array): string => `sha256:${createHash("sha256").update(value).digest("hex")}`;
const inside = (parent: string, target: string) => target === parent || target.startsWith(`${parent}/`);
const sourceFile = /\.[cm]?[jt]sx?$/i;
const omittedDirectories = new Set(["node_modules", ".git", "dist", "coverage", ".monoatlas"]);
const isBareModuleSpecifier = (specifier: string, sourceAlias: unknown) => !specifier.startsWith(".") && !specifier.startsWith("/") && !specifier.startsWith("file:") &&
  !(typeof sourceAlias === "string" && (specifier === sourceAlias || specifier.startsWith(`${sourceAlias}/`)));

/** Observe bytes and kinds, never following a repository symlink. */
export function observeChangePath(root: string, relative: string): PathState {
  const absolute = path.resolve(root, relative);
  let state;
  try {
    state = observeRepositoryPath(root, absolute);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "NOT_A_DIRECTORY") return { path: relative, kind: "blocked", code: (error as NodeJS.ErrnoException).code };
    throw error;
  }
  return { path: relative, kind: state.kind, ...(state.kind === "file" ? { fingerprint: contentFingerprint(fs.readFileSync(absolute)) } : {}) };
}

function moduleRequire(expression: ts.Expression) {
  return (ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression) &&
      expression.expression.text === "module" && expression.name.text === "require") ||
    (ts.isElementAccessExpression(expression) && ts.isIdentifier(expression.expression) &&
      expression.expression.text === "module" && expression.argumentExpression &&
      ts.isStringLiteralLike(expression.argumentExpression) && expression.argumentExpression.text === "require");
}

function isRecognizedCall(expression: ts.Expression) {
  if (expression.kind === ts.SyntaxKind.ImportKeyword) return true;
  if (ts.isIdentifier(expression)) return expression.text === "require";
  if (moduleRequire(expression)) return true;
  if (!ts.isPropertyAccessExpression(expression)) return false;
  const isRequireResolve = ts.isIdentifier(expression.expression) && expression.expression.text === "require" && expression.name.text === "resolve";
  const isImportMetaResolve = ts.isMetaProperty(expression.expression) && expression.expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
    expression.expression.name.text === "meta" && expression.name.text === "resolve";
  return isRequireResolve || isImportMetaResolve || ["mock", "doMock", "unmock", "doUnmock"].includes(expression.name.text);
}

function callDependency(node: ts.Node, source: ts.SourceFile, unknown: Limitation[]) {
  let expression: ts.Expression | undefined;
  let argument: ts.Expression | undefined;
  let sourceKind: string | undefined;
  let referenceKind = "module";
  if (ts.isCallExpression(node) && isRecognizedCall(node.expression)) {
    expression = node.expression;
    argument = node.arguments[0];
    if (expression.kind === ts.SyntaxKind.ImportKeyword) sourceKind = "dynamic-import";
    else if (ts.isIdentifier(expression) && expression.text === "require") sourceKind = "require";
    else if (moduleRequire(expression)) { sourceKind = "module-require"; referenceKind = "path-sensitive"; }
    else if (ts.isPropertyAccessExpression(expression)) {
      sourceKind = expression.name.text === "resolve" ? "resolve-call" : "mock-call";
      referenceKind = "path-sensitive";
    }
  } else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "URL" &&
      node.arguments?.[1] && ts.isPropertyAccessExpression(node.arguments[1]) &&
      ts.isMetaProperty(node.arguments[1].expression) && node.arguments[1].expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
      node.arguments[1].expression.name.text === "meta" && node.arguments[1].name.text === "url") {
    expression = node.expression;
    argument = node.arguments[0];
    referenceKind = "path-sensitive";
    sourceKind = "new-url";
  }
  if (!expression) return null;
  if (!argument || !ts.isStringLiteralLike(argument)) unknown.push({ code: "dynamic-dependency", path: source.fileName, position: node.getStart(source) });
  return argument && ts.isStringLiteralLike(argument) ? { argument, sourceKind, referenceKind } : null;
}

export function dependencyLiterals(file: string, contents: string): { dependencies: Literal[]; unknown: Limitation[]; } {
  const source = ts.createSourceFile(file, contents, ts.ScriptTarget.Latest, true);
  const dependencies: Literal[] = [];
  const unknown: Limitation[] = [];
  function visit(node: ts.Node) {
    let argument;
    let referenceKind = "module";
    let sourceKind;
    if (ts.isJSDocImportTag(node) && node.moduleSpecifier) {
      argument = node.moduleSpecifier;
      sourceKind = "jsdoc-import";
    } else if (node.kind === (ts.SyntaxKind as typeof ts.SyntaxKind & { JSDocImportType?: number }).JSDocImportType) {
      const jsDocArgument = (node as ts.ImportTypeNode).argument;
      argument = ts.isLiteralTypeNode(jsDocArgument) ? jsDocArgument.literal : jsDocArgument;
      sourceKind = "jsdoc-import-type";
    } else if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) argument = node.moduleSpecifier;
    else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      argument = node.moduleReference.expression;
      sourceKind = "import-equals";
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      argument = node.argument.literal;
      sourceKind = "import-type";
    } else {
      const call = callDependency(node, source, unknown);
      if (call) ({ argument, sourceKind, referenceKind } = call);
    }
    if (argument && ts.isStringLiteralLike(argument)) {
      const position = argument.getStart(source);
      if (!dependencies.some((entry) => entry.position === position)) dependencies.push({
        specifier: argument.text,
        position,
        end: argument.getEnd(),
        syntax: ts.SyntaxKind[node.kind],
        literalSyntax: ts.SyntaxKind[argument.kind],
        sourceKind: sourceKind ?? (ts.isImportDeclaration(node) ? "import" : ts.isExportDeclaration(node) ? "export" : "unknown"),
        referenceKind,
      });
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
      ["join", "resolve"].includes(node.expression.name.text) && node.arguments.some((entry) =>
        ts.isIdentifier(entry) && ["__dirname", "__filename"].includes(entry.text) ||
        ts.isPropertyAccessExpression(entry) && ts.isMetaProperty(entry.expression) && entry.expression.name.text === "meta" && entry.name.text === "url")) {
      unknown.push({ code: "path-sensitive-computed", path: file, position: node.getStart(source) });
    }
    for (const doc of (node as ts.Node & { jsDoc?: ts.JSDoc[] }).jsDoc ?? []) visit(doc);
    ts.forEachChild(node, visit);
  }
  visit(source);
  if ((source as ts.SourceFile & { parseDiagnostics: ts.Diagnostic[] }).parseDiagnostics.length) unknown.push({ code: "syntax-errors", path: file });
  return { dependencies, unknown };
}

/** Add CSS, HTML and script style references that affect a repository global stylesheet scope. */
function observeGlobalStyles(root: string, config: Settings, comparison: Comparison, entries: Map<string, PathState>, relevant: Set<string>, imports: Dependency[], limitations: Limitation[]) {
  const scopePath = comparison.scope.path;
  const inventory = observeStyleInventory({ ...config, root });
  const styleFiles = new Set([...inventory.files.keys()].filter(isStylesheet));

  for (const name of inventory.unknown) {
    // The style inventory only records untrusted links here; it never descends into them.
    limitations.push({ code: "style-inventory-unknown", path: name,
      message: "This path could contain a stylesheet importer or target, but the style inventory did not follow it." });
  }

  for (const [file, absolute] of [...inventory.files].sort(([a], [b]) => a.localeCompare(b))) {
    let parsed;
    try {
      const text = fs.readFileSync(absolute, "utf8");
      if (isStylesheet(file)) {
        if (!file.endsWith(".css")) {
          limitations.push({ code: "unsupported-style-syntax", path: file,
            message: "Only CSS syntax is parsed for global stylesheet dependency observation." });
          continue;
        }
        parsed = parseStyleFacts(text, file);
      } else if (file.endsWith(".html")) parsed = parseStyleHtmlImports(text, file);
      else parsed = parseStyleScriptImports(text, file);
    } catch (error) {
      if (inside(scopePath, file) || isStylesheet(file) || sourceFile.test(file) || file.endsWith(".html")) {
        limitations.push({ code: "style-facts-unavailable", path: file, message: (error instanceof Error ? error.message : String(error)) });
      }
      continue;
    }

    const unknown = "unrecognized" in parsed ? parsed.unrecognized ?? [] : [];
    for (const fact of unknown) limitations.push({ code: "unrecognized-style-reference", path: file, ...fact });
    for (const dependency of parsed.imports ?? []) {
      const edge = resolveStyleImport(config, inventory, file, dependency);
      const target = edge.target;

      relevant.add(file);
      if (target) {
        relevant.add(target);
        entries.set(target, observeChangePath(root, target));
      }
      if (!imports.some((entry) => entry.path === file && entry.specifier === dependency.specifier && entry.target === target)) {
        imports.push({ path: file, ...dependency, target: target ?? null,
          status: edge.resolved ? "resolved" : "unresolved", automatic: false });
      }
      if (!edge.resolved) limitations.push({ code: "unresolved-style-dependency", path: file, specifier: dependency.specifier,
        message: "The style dependency has no unique static repository target; review it before changing the global stylesheet contract." });
    }
  }

  for (const file of styleFiles) {
    relevant.add(file);
    entries.set(file, observeChangePath(root, file));
  }
  // A missing required stylesheet is still a precondition, including every parent kind.
  for (const requirement of comparison.requirements) {
    if (requirement.path !== `${scopePath}/globals.css`) continue;
    let current = requirement.path;
    while (current !== ".") {
      if (!entries.has(current)) entries.set(current, observeChangePath(root, current));
      relevant.add(current);
      current = path.posix.dirname(current);
    }
  }
}

/** Inventory the selected feature and its incoming/outgoing static dependencies. */
export function observeArchitectureChange(root: string, config: Settings, comparison: Comparison, proposed = config): ArchitectureObservation {
  const featurePath = comparison.scope.path;
  const selection = observeRepositorySelection(root, {
    respectGitignore: config.tooling?.respectGitignore,
    ignores: config.tooling?.ignores,
  });
  const entries = new Map<string, PathState>();
  const contents = new Map<string, string>();
  const limitations: Limitation[] = [{ code: "dependency-scope", message: "Dependency inventory covers configured source, packages and test roots, relative imports, the configured source alias and static TypeScript paths mappings. It does not inspect installed packages or evaluate bundler-only aliases; runtime-computed dependencies also require review." }];
  function walk(relative: string) {
    const rootInput = relative === config.paths.source || relative === config.paths.packages || relative === config.paths.tests;
    const directoryDecision = selection.classify(relative, { directory: true, required: rootInput });
    if (!directoryDecision.visible && !selection.mayTraverse(relative)) return;
    const state = observeChangePath(root, relative);
    entries.set(relative, state);
    if (state.kind === "file") {
      if (sourceFile.test(relative)) contents.set(relative, fs.readFileSync(path.join(root, relative), "utf8"));
      return;
    }
    if (state.kind !== "directory") return;
    for (const item of fs.readdirSync(path.join(root, relative), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (omittedDirectories.has(item.name)) continue;
      if (item.isSymbolicLink()) {
        if (inside(featurePath, `${relative}/${item.name}`)) observeChangePath(root, `${relative}/${item.name}`);
        limitations.push({ code: "symlink-not-scanned", path: `${relative}/${item.name}` });
        continue;
      }
      const child = `${relative}/${item.name}`;
      const decision = selection.classify(child, { directory: item.isDirectory() });
      if (!decision.visible && (!item.isDirectory() || !selection.mayTraverse(child))) continue;
      walk(child);
    }
  }
  for (const relative of [...new Set([config.paths.source, config.paths.packages, config.paths.tests,
    ...(config.testing?.roots ?? []).map((entry) => entry.path)].filter(Boolean))].sort()) walk(relative);
  // Include absent targets and parent kinds as collision/foundation preconditions.
  const candidates = (settings: Settings) => publicEntrypointsForSettings({ publicEntrypoints: getRuleControl(settings.rules, "BOUNDARY-007").options.entrypoints as readonly string[] })
    .map((entry: string) => path.posix.join(featurePath, entry));
  const beforeEntrypoints = candidates(config);
  const afterEntrypoints = candidates(proposed);
  const publicEntrypoints = [...new Set([...beforeEntrypoints, ...afterEntrypoints])].sort();
  if (!publicEntrypoints.length || publicEntrypoints.some((entry) => !inside(featurePath, entry) || entry === featurePath)) {
    throw new TypeError("BOUNDARY-007 publicEntrypoints must identify files inside the feature boundary.");
  }
  const required = comparison.requirements.flatMap((entry) => {
    if (entry.requirement !== "application-entrypoint" || entries.get(entry.path)?.kind === "file") return [entry.path];
    const directory = path.posix.dirname(entry.path);
    return seedRuntimeCatalog["react-vite"].applicationEntrypoints.map((name) => path.posix.join(directory, name));
  });
  const targets = [...required, ...comparison.boundaries.map((entry) => entry.path), ...publicEntrypoints, featurePath];
  for (const target of targets) {
    let current = target;
    while (current !== ".") {
      if (!entries.has(current)) entries.set(current, observeChangePath(root, current));
      current = path.posix.dirname(current);
    }
  }
  const resolverContext = createResolverContext();
  const imports: Dependency[] = [];
  const relevant = new Set([...entries.keys()].filter((entry) => inside(featurePath, entry)));
  for (const target of targets) relevant.add(target);
  for (const [file, text] of [...contents].sort(([a], [b]) => a.localeCompare(b))) {
    const parsed = dependencyLiterals(file, text);
    if (inside(featurePath, file)) limitations.push(...parsed.unknown);
    for (const dependency of parsed.dependencies) {
      const resolved = resolveModuleSpecifier({ importerPath: path.join(root, file), specifier: dependency.specifier, settings: config, resolverContext, cwd: root });
      let unsupportedLocalPath = null;
      if (!resolved && (dependency.specifier.startsWith("/") || dependency.specifier.startsWith("file:"))) {
        try {
          const absolute = dependency.specifier.startsWith("file:")
            ? fileURLToPath(new URL(dependency.specifier))
            : path.resolve(dependency.specifier);
          const relative = path.relative(root, absolute);
          if (relative && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) {
            unsupportedLocalPath = relative.split(path.sep).join("/");
          }
        } catch {
          // Invalid file URLs stay outside the statically resolvable inventory.
        }
      }
      const target = resolved?.target ? path.relative(root, resolved.target).split(path.sep).join("/") : unsupportedLocalPath;
      const candidate = resolved?.unresolved ? path.relative(root, resolved.unresolved).split(path.sep).join("/") : null;
      if (!inside(featurePath, file) && !(target && inside(featurePath, target)) && !(candidate && inside(featurePath, candidate))) continue;
      if (target) {
        // Do not read targets reached through links or outside the repository.
        entries.set(target, observeChangePath(root, target));
        relevant.add(target);
      }
      relevant.add(file);
      imports.push({ path: file, ...dependency,
        ...(unsupportedLocalPath ? { referenceKind: "unsupported-path" } : {}),
        target, status: target ? "resolved" : "unresolved", automatic: false });
      if (!target) limitations.push({ code: "unresolved-dependency", path: file, specifier: dependency.specifier,
        message: !resolved && isBareModuleSpecifier(dependency.specifier, config.alias)
          ? "This bare module specifier was not resolved by the local repository inventory. It may name an installed package or a project-specific alias; the planner does not inspect package installations or custom aliases. Review whether it is affected by this change."
          : "No unique static repository target was resolved. Review this dependency before changing the feature's files or public contract." });
    }
  }
  for (const target of [...relevant]) {
    let parent = path.posix.dirname(target);
    while (parent !== ".") {
      relevant.add(parent);
      parent = path.posix.dirname(parent);
    }
  }
  if (comparison.contractTransition?.id === "global-styles") {
    observeGlobalStyles(root, config, comparison, entries, relevant, imports, limitations);
  }
  const relations = comparison.portTransition ? {
    portsAndAdapters: observePortAdapterRelations({ root, config, resolverContext, scopePath: featurePath,
      files: [...contents.keys()].filter((file) => inside(featurePath, file)),
      sources: new Map([...contents].map(([file, text]) => [path.resolve(root, file), text])) }),
    targetPortsAndAdapters: observePortAdapterRelations({ root, config: proposed, resolverContext, scopePath: featurePath,
      files: [...contents.keys()].filter((file) => inside(featurePath, file)),
      sources: new Map([...contents].map(([file, text]) => [path.resolve(root, file), text])) }),
  } : {};
  return {
    ...relations,
    entries: [...relevant].sort().map((target) => entries.get(target) ?? observeChangePath(root, target)),
    imports, publicEntrypointCandidates: afterEntrypoints,
    satisfyingPublicEntrypoints: afterEntrypoints.filter((entry) => entries.get(entry)?.kind === "file"),
    publicEntrypoints: publicEntrypoints.filter((entry) => entries.get(entry)?.kind === "file"), limitations,
  };
}

interface ArchitectureObservation {
  entries: PathState[];
  imports: Dependency[];
  publicEntrypointCandidates: string[];
  satisfyingPublicEntrypoints: string[];
  publicEntrypoints: string[];
  limitations: Limitation[];
  portsAndAdapters?: ReturnType<typeof observePortAdapterRelations>;
  targetPortsAndAdapters?: ReturnType<typeof observePortAdapterRelations>;
}
