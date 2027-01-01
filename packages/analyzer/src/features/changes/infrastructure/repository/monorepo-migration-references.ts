import fs from "node:fs";
import path from "node:path";

import ts from "typescript";

import { contentFingerprint, dependencyLiterals, observeChangePath } from "#src/features/changes/infrastructure/repository/change-observation.js";
import type { PathState } from "#src/features/changes/infrastructure/repository/change-observation.types.js";
import { moduleSpecifierCandidates } from "#src/features/repository/typescript.js";

const slash = (value: string) => value.replaceAll("\\", "/");
const cleanSpecifier = (value: string) => value.replace(/[?#].*$/, "");
const barePackageReference = (edge: Edge) => Boolean(edge.packageName || edge.via === "package-export" || edge.via === "package-main");
const insideRepo = (value: string) => typeof value === "string" && !path.posix.isAbsolute(value) && !value.split("/").includes("..");
const codePath = /\.[cm]?[jt]sx?$/i;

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
  const escaped = value.replaceAll("\\", "\\\\").replaceAll("\n", "\\n").replaceAll("\r", "\\r")
    .replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029");
  if (quote === "`") return `\`${escaped.replaceAll("`", "\\`").replaceAll("${", "\\${")}\``;
  return `${quote}${escaped.replaceAll(quote, `\\${quote}`)}${quote}`;
}

function lineAt(contents: string, position: number) {
  let line = 1;
  for (let index = 0; index < position; index += 1) if (contents[index] === "\n") line += 1;
  return line;
}

function preserveSuffixAndExtension(original: string, target: string) {
  const suffix = original.slice(cleanSpecifier(original).length);
  let cleanTarget = slash(target);
  const originalExtension = path.posix.extname(cleanSpecifier(original));
  const targetExtension = path.posix.extname(cleanTarget);
  if (originalExtension && targetExtension) cleanTarget = `${cleanTarget.slice(0, -targetExtension.length)}${originalExtension}`;
  else if (!originalExtension && targetExtension) cleanTarget = cleanTarget.slice(0, -targetExtension.length);
  return `${cleanTarget}${suffix}`;
}

function relativeSpecifier(importer: string, target: string, original: string) {
  let result = path.posix.relative(path.posix.dirname(importer), target);
  if (!result.startsWith(".")) result = `./${result}`;
  return preserveSuffixAndExtension(original, result);
}

function renamedPackageSpecifier(specifier: string, rename: Move | undefined) {
  if (!rename || typeof rename.from !== "string" || typeof rename.to !== "string") return null;
  if (specifier === rename.from) return rename.to;
  if (specifier.startsWith(`${rename.from}/`)) return `${rename.to}${specifier.slice(rename.from.length)}`;
  return null;
}

function pathMetadataBlockers(file: string, contents: string) {
  const source = ts.createSourceFile(file, contents, ts.ScriptTarget.Latest, true);
  const found: { code: string; message: string }[] = [];
  const isImportMeta = (node: ts.Node) => ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword && node.name.text === "meta";
  const metadataUseNeedsReview = (node: ts.Node, stableProperty: string) => {
    const parent = node.parent;
    if (ts.isPropertyAccessExpression(parent) && parent.expression === node) return parent.name.text !== stableProperty;
    if (ts.isElementAccessExpression(parent) && parent.expression === node) {
      return !parent.argumentExpression || !ts.isStringLiteralLike(parent.argumentExpression) || parent.argumentExpression.text !== stableProperty;
    }
    if (ts.isVariableDeclaration(parent) && parent.initializer === node && ts.isObjectBindingPattern(parent.name)) {
      return parent.name.elements.some((element) => element.dotDotDotToken || (element.propertyName ?? element.name).getText(source) !== stableProperty);
    }
    if (("name" in parent && parent.name === node) || ts.isTypeOfExpression(parent)) return false;
    return true;
  };
  function visit(node: ts.Node) {
    if (isImportMeta(node) && metadataUseNeedsReview(node, "env")) found.push({ code: "path-sensitive-reference", message: "This import.meta use may expose location-dependent module metadata." });
    if (ts.isIdentifier(node) && node.text === "module" && metadataUseNeedsReview(node, "exports")) found.push({ code: "path-sensitive-reference", message: "This module use may depend on the file's location." });
    if (ts.isIdentifier(node) && ["__dirname", "__filename"].includes(node.text)) found.push({ code: "path-sensitive-reference", message: `${node.text} may depend on the file's location.` });
    ts.forEachChild(node, visit);
  }
  visit(source);
  return found;
}

function resolverSettings(parsed: Settings & { tooling?: Settings }, root: string) {
  const tooling = parsed?.tooling;
  return {
    root,
    alias: parsed?.alias ?? tooling?.alias,
    paths: parsed?.paths ?? { source: tooling?.paths?.source ?? ".", features: tooling?.paths?.features },
  };
}

function projectedMatches({ root, importer, specifier, settings, moveMap, entries, blockers }: {
  root: string; importer: string; specifier: string; settings: ReturnType<typeof resolverSettings>;
  moveMap: Map<string, string>; entries: Map<string, PathState>; blockers: ReturnType<typeof blocker>[];
}) {
  const resolution = moduleSpecifierCandidates({ importerPath: path.resolve(root, importer), specifier, settings, cwd: root });
  if (!resolution?.candidates?.length) return null;
  const matches = new Set<string>();
  const sourceForDestination = new Map([...moveMap].map(([source, destination]) => [destination, source]));
  for (const candidate of resolution.candidates) {
    const relative = slash(path.relative(root, candidate));
    if (!insideRepo(relative)) continue;
    const sourcePath = sourceForDestination.get(relative);
    if (!sourcePath && moveMap.has(relative)) continue;
    const observedPath = sourcePath ?? relative;
    let state;
    try { state = observeChangePath(root, observedPath); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === "SYMLINK_PATH") blockers.push(blocker("symlink-not-followed", observedPath, (error instanceof Error ? error.message : String(error))));
        continue;
      }
    entries.set(observedPath, entries.get(observedPath) ?? state);
    if (state.kind === "file") matches.add(relative);
  }
  return [...matches].sort();
}

/** Plan static import edits for repository-wide workspace moves and package API changes.
 * @param {{ root: string, parsed: object, observation?: object, moves?: readonly object[], packageRename?: object, publicEntries?: object }} options
 */
export function planMonorepoMigrationReferences({ root, parsed = {}, observation, moves = [], packageRename, publicEntries = {} }: {
  root?: string; parsed?: Settings & { tooling?: Settings }; moves?: readonly Move[]; observation?: Observation;
  packageRename?: Move; publicEntries?: Record<string, string>;
} = {}): MigrationPlan {
  void parsed; // The resolver facts in observation are the authoritative current resolution.
  const repositoryRoot = path.resolve(root ?? process.cwd());
  const settings = resolverSettings(parsed, repositoryRoot);
  const blockers: ReturnType<typeof blocker>[] = [];
  const limitations = [];
  const moveMap = new Map<string, string>();
  for (const move of moves) {
    const from = slash(move?.from ?? "").replace(/^\.\//, "");
    const to = slash(move?.to ?? "").replace(/^\.\//, "");
    if (!from || !to || !insideRepo(from) || !insideRepo(to) || from === ".monoatlas" || from.startsWith(".monoatlas/")) {
      blockers.push(blocker("unsafe-move-path", from || null, "Move paths must be repository-relative and cannot traverse outside the repository or enter .monoatlas."));
      continue;
    }
    moveMap.set(from, to);
  }

  const entries = new Map((observation?.entries ?? []).map((entry) => [entry.path, entry]));
  const contentsByPath = new Map<string, string>();
  const read = (relative: string) => {
    if (!insideRepo(relative) || relative === ".monoatlas" || relative.startsWith(".monoatlas/")) {
      blockers.push(blocker("unsafe-reference-path", relative, "The affected reference path is not a safe repository-relative path."));
      return null;
    }
    let currentState;
    try { currentState = observeChangePath(repositoryRoot, relative); }
    catch (error) {
      if (!entries.has(relative)) entries.set(relative, { path: relative, kind: "blocked", code: (error as NodeJS.ErrnoException).code ?? "path-observation-failed" });
      blockers.push(blocker((error as NodeJS.ErrnoException).code === "SYMLINK_PATH" ? "symlink-not-followed" : "path-observation-failed", relative, (error instanceof Error ? error.message : String(error))));
      return null;
    }
    if (!entries.has(relative)) entries.set(relative, currentState);
    if (currentState.kind !== "file") {
      blockers.push(blocker("reference-file-unreadable", relative, "An affected importer or moved source is not an observed regular file."));
      return null;
    }
    if (!contentsByPath.has(relative)) {
      const bytes = fs.readFileSync(path.resolve(repositoryRoot, relative));
      const text = bytes.toString("utf8");
      if (!Buffer.from(text, "utf8").equals(bytes)) {
        blockers.push(blocker("source-not-utf8", relative, "This affected source file is not valid UTF-8."));
        return null;
      }
      contentsByPath.set(relative, text);
    }
    return contentsByPath.get(relative) ?? null;
  };

  const editsByPath = new Map<string, { original: string; edits: Edit[] }>();
  const imports = observation?.imports ?? [];
  const relevantPaths = new Set([...moveMap.keys(), ...imports.map((edge) => edge.path)]);
  const collectObservationLimitations = () => {
    for (const limitation of observation?.limitations ?? []) {
      if (limitation.path && relevantPaths.has(limitation.path) && ["dynamic-or-unresolved-import", "dynamic-dependency", "path-sensitive-computed", "syntax-errors"].includes(limitation.code)) {
        const issue = blocker(limitation.code === "syntax-errors" ? "syntax-errors" : "computed-dependency", limitation.path,
          "This affected file contains a dependency or path reference that cannot be rewritten safely.", { position: limitation.position, specifier: limitation.specifier });
        blockers.push(issue);
        limitations.push({ code: issue.code, path: issue.path, message: issue.message });
      }
    }
  };
  collectObservationLimitations();

  for (const source of moveMap.keys()) read(source);
  const importers = new Set(imports.map((edge) => edge.path));
  for (const importer of importers) read(importer);
  for (const [file, text] of contentsByPath) {
    if (!codePath.test(file)) continue;
    const parsedFile = dependencyLiterals(file, text);
    for (const unknown of parsedFile.unknown) {
      const issue = blocker(unknown.code === "syntax-errors" ? "syntax-errors" : "computed-dependency", file,
        "This affected file contains a dependency that cannot be resolved from a static literal.", { position: unknown.position });
      blockers.push(issue);
      limitations.push({ code: issue.code, path: file, position: unknown.position, message: issue.message });
    }
    if (moveMap.has(file)) for (const issue of pathMetadataBlockers(file, text)) {
      blockers.push(blocker(issue.code, file, issue.message));
      limitations.push({ code: issue.code, path: file, message: issue.message });
    }
  }

  const sourceFiles = new Map<string, ReturnType<typeof dependencyLiterals>["dependencies"]>();
  for (const source of moveMap.keys()) {
    const text = contentsByPath.get(source);
    if (text === undefined || !codePath.test(source)) continue;
    sourceFiles.set(source, dependencyLiterals(source, text).dependencies);
  }

  // Add imports from moved files even if the observer did not include their edge.
  const candidateMap = new Map<string, Edge>();
  for (const edge of imports) {
    const key = `${edge.path}\0${edge.line ?? ""}\0${edge.specifier ?? ""}`;
    const previous = candidateMap.get(key);
    if (!previous) candidateMap.set(key, edge);
    else {
      const targets = new Set([previous.sourceTarget, edge.sourceTarget].filter((value) => typeof value === "string"));
      if (targets.size > 1 || previous.status !== edge.status && [previous.status, edge.status].includes("unknown")) {
        blockers.push(blocker("host-resolution-conflict", edge.path, "Workspace hosts resolve this source literal differently; review it before migration.", { specifier: edge.specifier, line: edge.line }));
        candidateMap.set(key, { ...previous, sourceTarget: null, status: "unknown", resolutionConflict: true });
      }
    }
  }
  const candidates = [...candidateMap.values()];
  for (const [source, dependencies] of sourceFiles) for (const dependency of dependencies) {
    const line = lineAt(contentsByPath.get(source)!, dependency.position);
    if (!candidates.some((edge) => edge.path === source && edge.line === line && edge.specifier === dependency.specifier)) {
      candidates.push({ path: source, line, specifier: dependency.specifier, status: "unknown", sourceKind: dependency.sourceKind,
        referenceKind: dependency.referenceKind, sourceTarget: null });
    }
  }

  const planReference = (edge: Edge) => {
    const importer = edge.path;
    const currentTarget = edge.sourceTarget ?? (edge.target && !path.posix.isAbsolute(edge.target) ? edge.target : null);
    const packageRenameTarget = renamedPackageSpecifier(edge.specifier, packageRename);
    if (!moveMap.has(importer) && (!currentTarget || !moveMap.has(currentTarget)) && !packageRenameTarget) return;
    const movedImporter = moveMap.get(importer) ?? importer;
    const text = read(importer);
    if (text === null) return;
    const parsedFile = dependencyLiterals(importer, text);
    const candidatesForLiteral = parsedFile.dependencies.filter((item) => item.specifier === edge.specifier && lineAt(text, item.position) === edge.line);
    const literal = candidatesForLiteral.length === 1 ? candidatesForLiteral[0] : null;
    if (!literal) {
      if (moveMap.has(importer) || edge.sourceTarget || renamedPackageSpecifier(edge.specifier, packageRename)) {
        blockers.push(blocker("reference-range-missing", importer, "The observed dependency could not be matched to one source literal.", { specifier: edge.specifier, line: edge.line }));
      }
      return;
    }
    if (edge.referenceKind === "path-sensitive" || literal.referenceKind === "path-sensitive") {
      blockers.push(blocker("path-sensitive-reference", importer, "This path-sensitive reference needs manual review after the move.", { specifier: edge.specifier, position: literal.position }));
      limitations.push({ code: "path-sensitive-reference", path: importer, position: literal.position });
      return;
    }

    const resolvedTarget = edge.sourceTarget ?? (edge.target && !path.posix.isAbsolute(edge.target) ? edge.target : null);
    const targetMove = resolvedTarget ? moveMap.get(resolvedTarget) : null;
    const chooseSpecifier = (): string | null | undefined => {
      let nextSpecifier = null;
      const renamed = renamedPackageSpecifier(edge.specifier, packageRename);
      if (renamed) nextSpecifier = renamed;
      const publicEntry = resolvedTarget && publicEntries[resolvedTarget];
      const extraction = Object.keys(publicEntries).length > 0;
      if (!nextSpecifier && targetMove) {
        if (extraction && !moveMap.has(importer) && !publicEntry) {
          blockers.push(blocker("extraction-private-consumer", importer, "This consumer targets a moved private file. Declare a public entry or update the API design before extraction.", { specifier: edge.specifier }));
          return undefined;
        }
        if (publicEntry && !moveMap.has(importer)) nextSpecifier = publicEntry;
        else if (edge.specifier.startsWith(".") || edge.via === "ts-paths" || edge.via === "package-import") {
          nextSpecifier = relativeSpecifier(moveMap.has(importer) ? movedImporter : importer, targetMove, edge.specifier);
        }
      } else if (!nextSpecifier && moveMap.has(importer) && resolvedTarget) {
        if (edge.specifier.startsWith(".") || edge.via === "ts-paths" || edge.via === "package-import") {
          if (extraction) {
            blockers.push(blocker("extraction-private-dependency", importer, "The extracted code still depends on private code outside the package. Select the complete pure subgraph or redesign its public dependency.", { specifier: edge.specifier }));
            return undefined;
          }
          nextSpecifier = relativeSpecifier(movedImporter, moveMap.get(resolvedTarget) ?? resolvedTarget, edge.specifier);
        }
      }

      return nextSpecifier;
    };
    const nextSpecifier = chooseSpecifier();
    if (nextSpecifier === undefined) return;
    const localLike = edge.specifier?.startsWith(".") || edge.via === "ts-paths" || edge.via === "package-import" || edge.referenceKind === "unsupported-path";
    if (!nextSpecifier) {
      if ((moveMap.has(importer) && localLike) || targetMove && !barePackageReference(edge) || localLike && edge.status !== "resolved") {
        blockers.push(blocker("unresolved-reference", importer, "A relevant local or alias reference lacks a unique observed target.", { specifier: edge.specifier, line: edge.line }));
        limitations.push({ code: "unresolved-reference", path: importer, specifier: edge.specifier });
      }
      return;
    }
    if (nextSpecifier === edge.specifier) return;
    if (nextSpecifier.startsWith(".")) {
      const intended = targetMove ?? resolvedTarget;
      const matches = projectedMatches({ root: repositoryRoot, importer: movedImporter, specifier: nextSpecifier,
        settings, moveMap, entries, blockers });
      if (!matches || matches.length !== 1 || matches[0] !== intended) {
        blockers.push(blocker("projected-resolution-ambiguous", importer,
          "The rewritten local reference does not resolve uniquely to the intended moved file in the projected layout.",
          { specifier: edge.specifier, proposedSpecifier: nextSpecifier, target: intended, candidates: matches ?? [] }));
        return;
      }
    }
    const raw = text.slice(literal.position, literal.end);
    const current = editsByPath.get(importer) ?? { original: text, edits: [] };
    current.edits.push({ start: literal.position, end: literal.end, value: quoteLiteral(nextSpecifier, raw) });
    editsByPath.set(importer, current);
  };
  for (const edge of candidates) planReference(edge);

  const updates = [...editsByPath].map(([file, { original, edits }]) => {
    let contents = original;
    for (const edit of edits.sort((left, right) => right.start - left.start)) contents = `${contents.slice(0, edit.start)}${edit.value}${contents.slice(edit.end)}`;
    return { path: file, contents, sourceFingerprint: contentFingerprint(original), contentFingerprint: contentFingerprint(contents) };
  }).filter((update) => update.contents !== contentsByPath.get(update.path));

  return {
    updates,
    entries: [...entries.values()].sort((left, right) => left.path.localeCompare(right.path)),
    blockers: [...new Map(blockers.map((item) => [`${item.code}\0${item.path}\0${item.position ?? ""}\0${item.specifier ?? ""}`, item])).values()],
    limitations: [...new Map(limitations.map((item) => [`${item.code}\0${item.path}\0${item.position ?? ""}`, item])).values()],
  };
}

interface MigrationPlan {
  updates: {
    path: string;
    contents: string;
    contentFingerprint: string;
    sourceFingerprint: string;
  }[];
  entries: PathState[];
  blockers: ReturnType<typeof blocker>[];
  limitations: { code: string; path: string | null | undefined; message?: string; position?: number; specifier?: string }[];
}
