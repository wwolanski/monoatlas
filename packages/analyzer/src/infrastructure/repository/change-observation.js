import { createResolverContext } from "#src/infrastructure/repository/resolver-context.js";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { observeRepositoryPath } from "#src/infrastructure/repository/inspect-path.js";
import { publicEntrypointsForSettings, resolveModuleSpecifier } from "#src/infrastructure/repository/module-specifier-resolver.js";
import { getRuleControl } from "#src/domain/rules/rule-controls.js";
import { observePortAdapterRelations } from "#src/infrastructure/repository/port-adapter-observation.js";

export const contentFingerprint = (value) => `sha256:${createHash("sha256").update(value).digest("hex")}`;
const inside = (parent, target) => target === parent || target.startsWith(`${parent}/`);
const sourceFile = /\.[cm]?[jt]sx?$/i;
const omittedDirectories = new Set(["node_modules", ".git", "dist", "coverage", ".repoatlas"]);
const isBareModuleSpecifier = (specifier, sourceAlias) => !specifier.startsWith(".") && !specifier.startsWith("/") && !specifier.startsWith("file:") &&
  !(typeof sourceAlias === "string" && (specifier === sourceAlias || specifier.startsWith(`${sourceAlias}/`)));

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

export function dependencyLiterals(file, contents) {
  const source = ts.createSourceFile(file, contents, ts.ScriptTarget.Latest, true);
  const dependencies = [];
  const unknown = [];
  const isModuleRequire = (expression) => (
    (ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression) &&
      expression.expression.text === "module" && expression.name.text === "require") ||
    (ts.isElementAccessExpression(expression) && ts.isIdentifier(expression.expression) &&
      expression.expression.text === "module" && expression.argumentExpression &&
      ts.isStringLiteralLike(expression.argumentExpression) && expression.argumentExpression.text === "require")
  );
  function visit(node) {
    let argument;
    let referenceKind = "module";
    let sourceKind;
    if (node.kind === ts.SyntaxKind.JSDocImportTag && node.moduleSpecifier) {
      argument = node.moduleSpecifier;
      sourceKind = "jsdoc-import";
    } else if (node.kind === ts.SyntaxKind.JSDocImportType) {
      const jsDocArgument = node.argument;
      argument = ts.isLiteralTypeNode(jsDocArgument) ? jsDocArgument.literal : jsDocArgument;
      sourceKind = "jsdoc-import-type";
    } else if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) argument = node.moduleSpecifier;
    else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      argument = node.moduleReference.expression;
      sourceKind = "import-equals";
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      argument = node.argument.literal;
      sourceKind = "import-type";
    } else if (ts.isCallExpression(node) && (
      node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === "require") ||
      isModuleRequire(node.expression) ||
      (ts.isPropertyAccessExpression(node.expression) &&
        ((ts.isIdentifier(node.expression.expression) && node.expression.expression.text === "require" && node.expression.name.text === "resolve") ||
          (ts.isMetaProperty(node.expression.expression) && node.expression.expression.keywordToken === ts.SyntaxKind.ImportKeyword && node.expression.expression.name.text === "meta" && node.expression.name.text === "resolve") ||
          ["mock", "doMock", "unmock", "doUnmock"].includes(node.expression.name.text)))
    )) {
      argument = node.arguments[0];
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) sourceKind = "dynamic-import";
      else if (ts.isIdentifier(node.expression) && node.expression.text === "require") sourceKind = "require";
      else if (isModuleRequire(node.expression)) {
        sourceKind = "module-require";
        referenceKind = "path-sensitive";
      }
      else if (ts.isPropertyAccessExpression(node.expression)) {
        sourceKind = node.expression.name.text === "resolve" ? "resolve-call" : "mock-call";
        referenceKind = "path-sensitive";
      }
      if (!argument || !ts.isStringLiteralLike(argument)) unknown.push({ code: "dynamic-dependency", path: file, position: node.getStart(source) });
    } else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "URL" &&
      node.arguments?.[1] && ts.isPropertyAccessExpression(node.arguments[1]) &&
      ts.isMetaProperty(node.arguments[1].expression) && node.arguments[1].expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
      node.arguments[1].expression.name.text === "meta" && node.arguments[1].name.text === "url") {
      argument = node.arguments[0];
      referenceKind = "path-sensitive";
      sourceKind = "new-url";
      if (!argument || !ts.isStringLiteralLike(argument)) unknown.push({ code: "dynamic-dependency", path: file, position: node.getStart(source) });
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
    for (const doc of node.jsDoc ?? []) visit(doc);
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
  const limitations = [{ code: "dependency-scope", message: "Dependency inventory covers configured source, packages and test roots, relative imports and the configured source alias. It does not inspect installed packages or resolve custom aliases; runtime-computed dependencies also require review." }];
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
  const candidates = (settings) => publicEntrypointsForSettings({ publicEntrypoints: getRuleControl(settings.rules, "BOUNDARY-007").options.entrypoints })
    .map((entry) => path.posix.join(featurePath, entry));
  const beforeEntrypoints = candidates(config);
  const afterEntrypoints = candidates(proposed);
  const publicEntrypoints = [...new Set([...beforeEntrypoints, ...afterEntrypoints])].sort();
  if (!publicEntrypoints.length || publicEntrypoints.some((entry) => !inside(featurePath, entry) || entry === featurePath)) {
    throw new TypeError("BOUNDARY-007 publicEntrypoints must identify files inside the feature boundary.");
  }
  const targets = [...comparison.requirements.map((entry) => entry.path), ...comparison.boundaries.map((entry) => entry.path), ...publicEntrypoints, featurePath];
  for (const target of targets) {
    let current = target;
    while (current !== ".") {
      if (!entries.has(current)) entries.set(current, observeChangePath(root, current));
      current = path.posix.dirname(current);
    }
  }
  const resolverContext = createResolverContext();
  const imports = [];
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
        message: isBareModuleSpecifier(dependency.specifier, config.alias)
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
  const relations = comparison.change?.kind === "configure-ports-and-adapters" ? {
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
