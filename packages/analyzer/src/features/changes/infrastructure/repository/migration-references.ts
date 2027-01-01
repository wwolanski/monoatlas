import fs from "node:fs";
import path from "node:path";

import ts from "typescript";

import { contentFingerprint, dependencyLiterals, observeChangePath } from "#src/features/changes/infrastructure/repository/change-observation.js";
import type { PathState } from "#src/features/changes/infrastructure/repository/change-observation.types.js";
import { preserveMigrationImportOrder } from "#src/features/changes/infrastructure/repository/migration-import-order.js";
import { createResolverContext } from "#src/features/repository/resolver.js";
import { moduleSpecifierCandidates, resolveModuleSpecifier } from "#src/features/repository/typescript.js";

const runtimeExtensions = new Set([".js", ".jsx", ".mjs", ".cjs"]);

const slash = (value: string) => value.split(path.sep).join("/");
const inside = (parent: string, candidate: string) => candidate === parent || candidate.startsWith(`${parent}/`);
const cleanSpecifier = (value: string) => value.replace(/[?#].*$/, "");

interface Edit { start: number; end: number; value: string }
interface Problem { position?: number; line?: number; specifier?: string; target?: string | null; proposedSpecifier?: string; candidates?: string[] }
interface Move { from: string; to: string }
interface Settings { paths?: { source?: string; features?: string }; alias?: string }
interface Edge {
  path: string; line?: number; specifier: string; position?: number; referenceKind?: string;
  sourceKind?: string; target?: string | null; sourceTarget?: string | null; via?: string;
  packageName?: string; status?: string; resolutionConflict?: boolean; sourceFile?: boolean;
}
interface Observation {
  entries?: readonly PathState[]; imports?: readonly Edge[];
  limitations?: readonly { path?: string; code: string; position?: number; specifier?: string }[];
}
function blocker(code: string, file: string | null | undefined, message: string, extra: Problem = {}) {
  return { code, path: file, message, ...extra };
}

function quoteLiteral(value: string, raw: string) {
  const quote = raw[0];
  const escaped = value
    .replaceAll("\\", "\\\\")
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
  if (quote === "`") return `\`${escaped.replaceAll("`", "\\`").replaceAll("${", "\\${")}\``;
  return `${quote}${escaped.replaceAll(quote, `\\${quote}`)}${quote}`;
}

function projectedCandidates(importer: string, specifier: string, root: string, config: Settings) {
  const resolution = moduleSpecifierCandidates({
    importerPath: path.resolve(root, importer),
    specifier,
    settings: config,
    cwd: root,
  });
  return resolution?.candidates.map((entry) => slash(path.relative(root, entry))) ?? [];
}

function generatedSpecifier(root: string, config: Settings, importer: string, target: string, original: string, kind: string, aliasSource?: string, previousTarget = "") {
  const sourceRoot = path.resolve(root, config.paths?.source ?? ".");
  const targetAbsolute = path.resolve(root, target);
  const alias = typeof config.alias === "string" ? config.alias.replace(/\/+$/, "") : "";
  const suffix = original.slice(cleanSpecifier(original).length);
  let base;
  if (kind === "alias" && aliasSource === "typescript-paths") {
    base = path.posix.join(path.posix.dirname(cleanSpecifier(original)),
      path.posix.relative(path.posix.dirname(previousTarget), target));
  } else if (kind === "alias" && alias && inside(sourceRoot, targetAbsolute)) {
    base = `${alias}/${slash(path.relative(sourceRoot, targetAbsolute))}`;
  } else {
    base = slash(path.relative(path.dirname(path.resolve(root, importer)), targetAbsolute));
    if (!base.startsWith(".")) base = `./${base}`;
  }
  const originalExtension = path.posix.extname(cleanSpecifier(original)).toLowerCase();
  const targetExtension = path.posix.extname(base).toLowerCase();
  if (runtimeExtensions.has(originalExtension) && targetExtension) {
    base = `${base.slice(0, -targetExtension.length)}${originalExtension}`;
  } else if (!originalExtension) {
    base = base.slice(0, -targetExtension.length);
    if (path.posix.basename(targetAbsolute).startsWith("index.")) base = path.posix.dirname(base);
  }
  return `${base}${suffix}`;
}

function checkProjectedResolution(root: string, config: Settings, importer: string, specifier: string, intended: string, hasFile: (candidate: string) => boolean) {
  const candidates = projectedCandidates(importer, specifier, root, config);
  const matches = [...new Set(candidates.filter(hasFile))];
  return matches.length === 1 && matches[0] === intended;
}

function staticPropertyName(node: ts.Node) {
  if (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) return node.text;
  if (ts.isComputedPropertyName(node) && ts.isStringLiteralLike(node.expression)) return node.expression.text;
  return null;
}

function metadataUseNeedsReview(node: ts.Node, stableProperty: string) {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.expression === node) return parent.name.text !== stableProperty;
  if (ts.isElementAccessExpression(parent) && parent.expression === node) {
    return !parent.argumentExpression || !ts.isStringLiteralLike(parent.argumentExpression) || parent.argumentExpression.text !== stableProperty;
  }
  if (ts.isVariableDeclaration(parent) && parent.initializer === node && ts.isObjectBindingPattern(parent.name)) {
    return parent.name.elements.some((element) => element.dotDotDotToken ||
      staticPropertyName(element.propertyName ?? element.name) !== stableProperty);
  }
  if (("name" in parent && parent.name === node) || ts.isTypeOfExpression(parent)) return false;
  return true;
}

function pathSensitiveReferences(file: string, contents: string, moved: boolean) {
  const source = ts.createSourceFile(file, contents, ts.ScriptTarget.Latest, true);
  const found: ReturnType<typeof blocker>[] = [];
  const isImportMeta = (node: ts.Node) => ts.isMetaProperty(node) &&
    node.keywordToken === ts.SyntaxKind.ImportKeyword && node.name.text === "meta";
  function visit(node: ts.Node) {
    if (moved && isImportMeta(node) && metadataUseNeedsReview(node, "env")) {
      found.push(blocker("path-sensitive-reference", file, "This import.meta use may expose location-dependent module metadata; review it after moving the file."));
    }
    if (moved && ts.isIdentifier(node) && node.text === "module" && metadataUseNeedsReview(node, "exports")) {
      found.push(blocker("path-sensitive-reference", file, "This module use may depend on the file's location; review it after moving the file."));
    }
    if (moved && ts.isIdentifier(node) && ["__dirname", "__filename"].includes(node.text)) {
      found.push(blocker("path-sensitive-reference", file, `${node.text} may depend on this file's location; review it after moving the file.`));
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return found;
}

function hasRequireBinding(contents: string, file: string) {
  const source = ts.createSourceFile(file, contents, ts.ScriptTarget.Latest, true);
  let bound = false;
  const bindsRequire = (name: ts.Node | undefined) => name !== undefined && ts.isIdentifier(name) && name.text === "require";
  function visit(node: ts.Node) {
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node)) && bindsRequire(node.name)) bound = true;
    else if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name?.text === "require") bound = true;
    else if ((ts.isImportClause(node) || ts.isImportSpecifier(node) || ts.isNamespaceImport(node) || ts.isImportEqualsDeclaration(node)) && bindsRequire(node.name)) bound = true;
    else if (ts.isCatchClause(node) && node.variableDeclaration && bindsRequire(node.variableDeclaration.name)) bound = true;
    if (!bound) ts.forEachChild(node, visit);
  }
  visit(source);
  return bound;
}

/** Plan literal module-reference edits for a set of repository file moves.
 * @param {{ root: string, config: object, moves?: readonly object[], observation?: object }} options
 */
export function planMigrationReferences({ root, config = {}, moves = [], observation }: { root?: string; config?: Settings; moves?: readonly Move[]; observation?: Observation } = {}): MigrationPlan {
  const resolverContext = createResolverContext();
  const absoluteRoot = path.resolve(root ?? process.cwd());
  const moveMap = new Map<string, string>();
  const moveSources = new Set<string>();
  for (const move of moves) {
    const from = slash(move?.from ?? "");
    const to = slash(move?.to ?? "");
    if (!from || !to || path.posix.isAbsolute(from) || path.posix.isAbsolute(to) || from.split("/").includes("..") || to.split("/").includes("..")) {
      throw new TypeError("moves must use repository-relative paths without parent traversal");
    }
    moveMap.set(from, to);
    moveSources.add(from);
  }

  const blockers: ReturnType<typeof blocker>[] = [];
  for (const limitation of observation?.limitations ?? []) {
    if (["dynamic-dependency", "path-sensitive-computed", "syntax-errors"].includes(limitation.code)) {
      blockers.push(blocker(limitation.code === "syntax-errors" ? "syntax-errors" : "computed-dependency", limitation.path,
        "Resolve this unrecognized dependency in the selected feature before moving its API files.", { position: limitation.position }));
    }
  }
  const entries = new Map<string, PathState>();
  const updatesByPath = new Map<string, { path: string; original: string; edits: Edit[] }>();
  const files = new Map<string, string>();
  const unreadable = new Set<string>();
  for (const entry of observation?.entries ?? []) entries.set(entry.path, entry);
  const observeFile = (relative: string) => {
    if (!entries.has(relative)) entries.set(relative, observeChangePath(absoluteRoot, relative));
    const state = entries.get(relative);
    if (state?.kind !== "file") return null;
    if (!files.has(relative) && !unreadable.has(relative)) {
      const bytes = fs.readFileSync(path.join(absoluteRoot, relative));
      const contents = bytes.toString("utf8");
      if (!Buffer.from(contents, "utf8").equals(bytes)) {
        unreadable.add(relative);
        blockers.push(blocker("source-not-utf8", relative, "This source file is not valid UTF-8 and cannot be rewritten safely."));
        return null;
      }
      files.set(relative, contents);
    }
    return files.get(relative) ?? null;
  };
  for (const from of moveSources) {
    if (observeFile(from) === null && !unreadable.has(from)) blockers.push(blocker("move-source-unreadable", from, "The moved source is not a readable regular file."));
  }

  const imports = new Map<string, Edge>();
  const observedReferences = new Set<string>();
  const matchedLiteralPositions = new Map<string, Set<number>>();
  for (const entry of observation?.imports ?? []) {
    const key = `${entry.path}\0${entry.position}\0${entry.specifier}`;
    imports.set(key, entry);
    if (moveSources.has(entry.path) || (entry.target && moveSources.has(entry.target))) observedReferences.add(key);
  }
  for (const from of moveSources) {
    const text = files.get(from);
    if (text === undefined) continue;
    const parsed = dependencyLiterals(from, text);
    for (const unknown of parsed.unknown) blockers.push(blocker(unknown.code === "syntax-errors" ? "syntax-errors" : "computed-dependency", from, "This moved file contains a dependency that cannot be rewritten from a static string literal.", { position: unknown.position }));
    for (const dependency of parsed.dependencies) imports.set(`${from}\0${dependency.position}\0${dependency.specifier}`, { path: from, ...dependency, sourceFile: true });
  }
  for (const edge of observation?.imports ?? []) observeFile(edge.path);

  const inventory = new Set((observation?.entries ?? []).filter((entry) => entry.kind === "file").map((entry) => entry.path));
  for (const file of moveSources) inventory.delete(file);
  for (const to of moveMap.values()) inventory.add(to);
  const projectedFileExists = (candidate: string) => inventory.has(candidate) ||
    (!moveSources.has(candidate) && !path.posix.isAbsolute(candidate) &&
      !candidate.split("/").includes("..") && observeFile(candidate) !== null);
  for (const [file, text] of files) {
    blockers.push(...pathSensitiveReferences(file, text, moveSources.has(file)));
  }

  const planReference = (edge: Edge) => {
    const edgeKey = `${edge.path}\0${edge.position}\0${edge.specifier}`;
    const importer = edge.path;
    const movedImporter = moveMap.get(importer) ?? importer;
    const text = observeFile(importer);
    if (text === null) return;
    const importerMoves = moveSources.has(importer);
    if (typeof edge.specifier !== "string") {
      if (importerMoves || observedReferences.has(edgeKey) || edge.referenceKind === "path-sensitive") {
        blockers.push(blocker("computed-dependency", importer,
          "This moved file contains a dependency that cannot be rewritten from a static string literal.", { position: edge.position }));
      }
      return;
    }
    const resolved = resolveModuleSpecifier({ importerPath: path.resolve(absoluteRoot, importer), specifier: edge.specifier, settings: config, resolverContext, cwd: absoluteRoot });
    const target = resolved?.target
      ? slash(path.relative(absoluteRoot, resolved.target))
      : edge.referenceKind === "unsupported-path" ? edge.target : null;
    const targetMove = target ? moveMap.get(target) : null;
    const observed = observedReferences.has(edgeKey);
    if (!importerMoves && !targetMove && !observed) return;
    const parsedImporter = dependencyLiterals(importer, text);
    if (importerMoves || targetMove || observed || edge.referenceKind === "path-sensitive") {
      for (const unknown of parsedImporter.unknown) blockers.push(blocker(unknown.code === "syntax-errors" ? "syntax-errors" : "computed-dependency", importer, "This relevant file also contains a dependency or path reference that cannot be resolved statically.", { position: unknown.position }));
    }
    if (resolved?.kind !== "relative" && resolved?.kind !== "alias") {
      const unsupportedLocalPath = edge.specifier.startsWith("/") || edge.specifier.startsWith("file:");
      const unsupportedAlias = /^(?:#|~|@\/)/.test(edge.specifier);
      if (!unsupportedLocalPath && !unsupportedAlias) return; // Bare dependencies are intentionally outside the local rewrite scope.
      if (!importerMoves && !targetMove && !(observed && unsupportedAlias)) return;
      blockers.push(blocker("unsupported-reference", importer, "This relevant reference uses a resolver form that cannot be rewritten safely.", { specifier: edge.specifier }));
      return;
    }
    if (!target || !resolved?.target) {
      if (importerMoves || observed) blockers.push(blocker("unresolved-reference", importer, "The local module reference has no unique existing target; review it before moving files.", { specifier: edge.specifier, position: edge.position }));
      return;
    }
    const nextTarget = targetMove ?? target;
    if (!targetMove && !importerMoves) return;
    if (edge.referenceKind === "path-sensitive") {
      blockers.push(blocker("path-sensitive-reference", importer, "This mock, URL, or resolver reference may depend on a file's location and needs manual review.", { specifier: edge.specifier, position: edge.position, target: nextTarget }));
      return;
    }
    if (edge.sourceKind === "require" && hasRequireBinding(text, importer)) {
      blockers.push(blocker("shadowed-require", importer, "A local binding named require makes this call ambiguous; review it before rewriting.", { specifier: edge.specifier, position: edge.position }));
      return;
    }
    const proposeSpecifier = () => {
      let nextSpecifier = resolved.aliasSource === "typescript-paths" &&
        checkProjectedResolution(absoluteRoot, config, movedImporter, edge.specifier, nextTarget, projectedFileExists)
        ? edge.specifier : generatedSpecifier(absoluteRoot, config, movedImporter, nextTarget, edge.specifier, resolved.kind, resolved.aliasSource, target);
      if (resolved.aliasSource === "typescript-paths" &&
          !checkProjectedResolution(absoluteRoot, config, movedImporter, nextSpecifier, nextTarget, projectedFileExists)) {
        nextSpecifier = generatedSpecifier(absoluteRoot, config, movedImporter, nextTarget, edge.specifier, "relative");
      }
      if (!checkProjectedResolution(absoluteRoot, config, movedImporter, nextSpecifier, nextTarget, projectedFileExists)) {
        const clean = cleanSpecifier(nextSpecifier);
        if (!path.posix.extname(cleanSpecifier(edge.specifier)) && path.posix.basename(nextTarget).startsWith("index.")) {
          const suffix = nextSpecifier.slice(clean.length);
          nextSpecifier = `${clean.replace(/\/$/, "")}/index${suffix}`;
        }
      }
      return nextSpecifier;
    };
    const nextSpecifier = proposeSpecifier();
    if (!checkProjectedResolution(absoluteRoot, config, movedImporter, nextSpecifier, nextTarget, projectedFileExists)) {
      blockers.push(blocker("projected-resolution-ambiguous", importer, "The rewritten specifier would not resolve uniquely to the intended file in the projected layout.", { specifier: edge.specifier, proposedSpecifier: nextSpecifier, target: nextTarget }));
      return;
    }
    const key = importer;
    const current = updatesByPath.get(key) ?? { path: importer, original: text, edits: [] };
    const parsedReferences = dependencyLiterals(importer, text).dependencies;
    const matchedPositions = matchedLiteralPositions.get(importer) ?? new Set<number>();
    let literal = parsedReferences.find((entry) => entry.position === edge.position && entry.specifier === edge.specifier &&
      !matchedPositions.has(entry.position));
    // Workspace import graphs may identify an affected literal by resolved
    // target without carrying a TypeScript source offset. Recover the exact
    // literal from the file parser, consuming same-specifier references in
    // source order so repeated imports remain independently editable.
    if (!literal) {
      const candidates = parsedReferences.filter((entry) => entry.specifier === edge.specifier && !matchedPositions.has(entry.position));
      const onObservedLine = Number.isInteger(edge.line) ? candidates.find((entry) => text.slice(0, entry.position).split("\n").length === edge.line) : null;
      literal = onObservedLine ?? candidates[0];
    }
    if (!literal) {
      if (parsedReferences.some((entry) => entry.specifier === edge.specifier)) return;
      blockers.push(blocker("reference-range-missing", importer, "The dependency literal could not be matched to its source range.", { specifier: edge.specifier, position: edge.position }));
      return;
    }
    matchedPositions.add(literal.position);
    matchedLiteralPositions.set(importer, matchedPositions);
    const raw = text.slice(literal.position, literal.end);
    current.edits.push({ start: literal.position, end: literal.end, value: quoteLiteral(nextSpecifier, raw) });
    updatesByPath.set(key, current);
  };
  for (const edge of imports.values()) planReference(edge);

  const updates = [...updatesByPath.values()].map(({ path: file, original, edits }) => {
    let contents = original;
    for (const edit of edits.sort((a, b) => b.start - a.start)) contents = `${contents.slice(0, edit.start)}${edit.value}${contents.slice(edit.end)}`;
    const orderedContents = preserveMigrationImportOrder(file, original, contents, config.alias);
    const importOrderChanged = orderedContents !== contents;
    contents = orderedContents;
    const sourceFingerprint = contentFingerprint(original);
    return { path: file, contents, contentFingerprint: contentFingerprint(contents), sourceFingerprint, importOrderChanged };
  }).filter((entry) => entry.contents !== files.get(entry.path));

  return {
    updates,
    blockers: [...new Map(blockers.map((entry) => [`${entry.code}\0${entry.path}\0${entry.position ?? ""}\0${entry.specifier ?? ""}`, entry])).values()],
    entries: [...entries.values()].sort((a, b) => a.path.localeCompare(b.path)),
  };
}

interface MigrationPlan {
  updates: {
    path: string;
    contents: string;
    contentFingerprint: string;
    sourceFingerprint: string;
    importOrderChanged: boolean;
  }[];
  entries: PathState[];
  blockers: ReturnType<typeof blocker>[];
}
