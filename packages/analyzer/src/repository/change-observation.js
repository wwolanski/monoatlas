import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import ts from "typescript";
import { observeRepositoryPath } from "#src/repository/inspect-path.js";
import { publicEntrypointsForSettings, resetModuleSpecifierResolverCaches, resolveModuleSpecifier } from "#src/repository/module-specifier-resolver.js";
import { getRuleControl } from "#src/config/rule-controls.js";

export const contentFingerprint = (value) => `sha256:${createHash("sha256").update(value).digest("hex")}`;
const inside = (parent, target) => target === parent || target.startsWith(`${parent}/`);
const sourceFile = /\.[cm]?[jt]sx?$/i;
const omittedDirectories = new Set(["node_modules", ".git", "dist", "coverage", ".repoatlas"]);

/** Observe bytes and kinds, never following a repository symlink. */
export function observeChangePath(root, relative) {
  const absolute = path.resolve(root, relative);
  let state;
  try {
    state = observeRepositoryPath(root, absolute);
  } catch (error) {
    if (error.code === "NOT_A_DIRECTORY") return { path: relative, kind: "blocked", code: error.code };
    throw error;
  }
  return { path: relative, kind: state.kind, ...(state.kind === "file" ? { fingerprint: contentFingerprint(fs.readFileSync(absolute)) } : {}) };
}

function dependencyLiterals(file, contents) {
  const source = ts.createSourceFile(file, contents, ts.ScriptTarget.Latest, true);
  const dependencies = [];
  const unknown = [];
  function visit(node) {
    let argument;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) argument = node.moduleSpecifier;
    else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) argument = node.moduleReference.expression;
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) argument = node.argument.literal;
    else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === "require"))) {
      argument = node.arguments[0];
      if (!argument || !ts.isStringLiteralLike(argument)) unknown.push({ code: "dynamic-dependency", path: file, position: node.getStart(source) });
    }
    if (argument && ts.isStringLiteralLike(argument)) dependencies.push({ specifier: argument.text, position: argument.getStart(source) });
    ts.forEachChild(node, visit);
  }
  visit(source);
  if (source.parseDiagnostics.length) unknown.push({ code: "syntax-errors", path: file });
  return { dependencies, unknown };
}

/** Inventory the selected feature and its incoming/outgoing static dependencies. */
export function observeArchitectureChange(root, config, comparison, proposed = config) {
  const featurePath = comparison.scope.path;
  const entries = new Map();
  const contents = new Map();
  const limitations = [{ code: "dependency-scope", message: "Dependency inventory covers configured source, packages and test roots, relative imports and the configured source alias. Custom resolver aliases and runtime-computed dependencies require review." }];
  function walk(relative) {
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
      walk(`${relative}/${item.name}`);
    }
  }
  for (const relative of [...new Set([config.paths.source, config.paths.packages, config.paths.tests,
    ...(config.testing?.roots ?? []).map((entry) => entry.path)].filter(Boolean))].sort()) walk(relative);
  // Include absent targets and parent kinds as collision/foundation preconditions.
  const candidates = (settings) => publicEntrypointsForSettings({ publicEntrypoints: getRuleControl(settings.rules, "ARCH-007").options.entrypoints })
    .map((entry) => path.posix.join(featurePath, entry));
  const beforeEntrypoints = candidates(config);
  const afterEntrypoints = candidates(proposed);
  const publicEntrypoints = [...new Set([...beforeEntrypoints, ...afterEntrypoints])].sort();
  if (!publicEntrypoints.length || publicEntrypoints.some((entry) => !inside(featurePath, entry) || entry === featurePath)) {
    throw new TypeError("ARCH-007 publicEntrypoints must identify files inside the feature boundary.");
  }
  const targets = [...comparison.requirements.map((entry) => entry.path), ...comparison.boundaries.map((entry) => entry.path), ...publicEntrypoints, featurePath];
  for (const target of targets) {
    let current = target;
    while (current !== ".") {
      if (!entries.has(current)) entries.set(current, observeChangePath(root, current));
      current = path.posix.dirname(current);
    }
  }
  resetModuleSpecifierResolverCaches();
  const imports = [];
  const relevant = new Set([...entries.keys()].filter((entry) => inside(featurePath, entry)));
  for (const target of targets) relevant.add(target);
  for (const [file, text] of [...contents].sort(([a], [b]) => a.localeCompare(b))) {
    const parsed = dependencyLiterals(file, text);
    if (inside(featurePath, file)) limitations.push(...parsed.unknown);
    for (const dependency of parsed.dependencies) {
      const resolved = resolveModuleSpecifier({ importerPath: path.join(root, file), specifier: dependency.specifier, settings: config, cwd: root });
      const target = resolved?.target ? path.relative(root, resolved.target).split(path.sep).join("/") : null;
      const candidate = resolved?.unresolved ? path.relative(root, resolved.unresolved).split(path.sep).join("/") : null;
      if (!inside(featurePath, file) && !(target && inside(featurePath, target)) && !(candidate && inside(featurePath, candidate))) continue;
      if (target) {
        // Do not read targets reached through links or outside the repository.
        entries.set(target, observeChangePath(root, target));
        relevant.add(target);
      }
      relevant.add(file);
      imports.push({ path: file, ...dependency, target, status: target ? "resolved" : "unresolved", automatic: false });
      if (!target) limitations.push({ code: "unresolved-dependency", path: file, specifier: dependency.specifier,
        message: "No unique static target was resolved. Review this dependency before changing the feature's files or public contract." });
    }
  }
  for (const target of [...relevant]) {
    let parent = path.posix.dirname(target);
    while (parent !== ".") {
      relevant.add(parent);
      parent = path.posix.dirname(parent);
    }
  }
  return {
    entries: [...relevant].sort().map((target) => entries.get(target) ?? observeChangePath(root, target)),
    imports, publicEntrypointCandidates: afterEntrypoints,
    satisfyingPublicEntrypoints: afterEntrypoints.filter((entry) => entries.get(entry)?.kind === "file"),
    publicEntrypoints: publicEntrypoints.filter((entry) => entries.get(entry)?.kind === "file"), limitations,
  };
}
