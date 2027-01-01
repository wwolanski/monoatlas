
import { minimatch } from "minimatch";
import ts from "typescript";
import { parseDocument } from "yaml";

import type path from "node:path";

function identifierName(node: ts.Node) {
  return ts.isIdentifier(node) || ts.isStringLiteral(node) ? node.text : null;
}

function jsonObject(source: string, file: string) {
  const parsed = ts.parseJsonText(file, source);
  if ((parsed as ts.JsonSourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics.length || !parsed.statements[0] || !ts.isExpressionStatement(parsed.statements[0]) ||
      !ts.isObjectLiteralExpression(parsed.statements[0].expression)) {
    throw new TypeError(`${file} must be a valid JSONC object.`);
  }
  return { parsed, object: parsed.statements[0].expression };
}

function hasComment(source: string) {
  return /\/\/|\/\*/.test(source);
}

function referencePath(property: ts.ObjectLiteralElementLike) {
  if (!ts.isPropertyAssignment(property) || identifierName(property.name) !== "path" || !ts.isStringLiteral(property.initializer)) return null;
  return property.initializer.text;
}

/** Append one TS project reference while retaining unrelated JSONC text and comments. */
export function addTypeScriptReference(source: string, file: string, packageRoot: string, repositoryRoot: string, pathApi: typeof path.posix): { contents: string; changed: boolean; } {
  const { parsed, object } = jsonObject(source, file);
  const references = object.properties.find((entry) => ts.isPropertyAssignment(entry) && identifierName(entry.name) === "references");
  const relative = pathApi.relative(pathApi.dirname(pathApi.resolve(repositoryRoot, file)), pathApi.resolve(repositoryRoot, packageRoot)).split(pathApi.sep).join("/");
  const requestedPath = relative.startsWith(".") ? relative : `./${relative}`;
  if (references) {
    if (!ts.isPropertyAssignment(references) || !ts.isArrayLiteralExpression(references.initializer)) throw new TypeError(`${file} references must be an array of project objects.`);
    for (const entry of references.initializer.elements) {
      if (!ts.isObjectLiteralExpression(entry)) throw new TypeError(`${file} references must contain project objects.`);
      const pathProperty = entry.properties.find((property) => referencePath(property) !== null);
      const value = pathProperty && referencePath(pathProperty);
      if (!value) throw new TypeError(`${file} contains a project reference without a string path.`);
      if (pathApi.resolve(repositoryRoot, pathApi.dirname(file), value) === pathApi.resolve(repositoryRoot, packageRoot)) return { contents: source, changed: false };
    }
    const array = references.initializer;
    const open = array.getStart(parsed);
    const close = array.end - 1;
    const body = source.slice(open + 1, close);
    if (hasComment(body)) throw new TypeError(`${file} references contains comments that require a manual update.`);
    const trimmed = body.trimEnd();
    const comma = trimmed && !trimmed.endsWith(",") ? "," : "";
    let replacement;
    if (!body.includes("\n")) replacement = `${trimmed}${comma}${trimmed ? " " : ""}${JSON.stringify({ path: requestedPath })}`;
    else {
      const lineStart = source.lastIndexOf("\n", close) + 1;
      const closeIndent = source.slice(lineStart, close).match(/^\s*/)?.[0] ?? "";
      replacement = `${trimmed}${comma}\n${closeIndent}  ${JSON.stringify({ path: requestedPath })}\n${closeIndent}`;
    }
    return { contents: `${source.slice(0, open + 1)}${replacement}${source.slice(close)}`, changed: true };
  }

  const open = object.getStart(parsed);
  const close = object.end - 1;
  const body = source.slice(open + 1, close);
  const lastProperty = object.properties.at(-1);
  const tail = lastProperty ? source.slice(lastProperty.end, close) : body;
  if (hasComment(tail)) throw new TypeError(`${file} has a trailing comment that requires a manual project-reference update.`);
  const trimmed = body.trimEnd();
  const comma = trimmed && !trimmed.endsWith(",") ? "," : "";
  const reference = `"references": [{"path": ${JSON.stringify(requestedPath)}}]`;
  let replacement;
  if (!body.includes("\n")) replacement = `${trimmed}${comma}${trimmed ? " " : ""}${reference}`;
  else {
    const lineStart = source.lastIndexOf("\n", close) + 1;
    const closeIndent = source.slice(lineStart, close).match(/^\s*/)?.[0] ?? "";
    replacement = `${trimmed}${comma}\n${closeIndent}  ${reference}\n${closeIndent}`;
  }
  return { contents: `${source.slice(0, open + 1)}${replacement}${source.slice(close)}`, changed: true };
}

function workspacePatternMatches(pattern: string, target: string) {
  if (!pattern) throw new TypeError("Workspace exclusion patterns must name a package path.");
  try {
    return minimatch(target, pattern, { dot: true, nocomment: true, nonegate: true });
  } catch (error) {
    throw new TypeError(`Workspace pattern ${JSON.stringify(pattern)} cannot be matched safely: ${(error instanceof Error ? error.message : String(error))}`, { cause: error });
  }
}

function addWorkspaceTarget(entries: unknown, target: string, file: string) {
  if (!Array.isArray(entries) || !entries.every((entry): entry is string => typeof entry === "string")) throw new TypeError(`${file} must declare workspace packages as a static string array.`);
  const excluded = entries.some((entry) => entry.startsWith("!") &&
    workspacePatternMatches(entry.slice(1), target));
  if (excluded) return { entries, changed: false, excluded: true };
  const included = entries.some((entry) => !entry.startsWith("!") &&
    workspacePatternMatches(entry, target));
  if (included) return { entries, changed: false, excluded: false };
  return { entries: [...entries, target], changed: true, excluded: false };
}

/** Add one package to the root npm workspace declarations using npm glob semantics. */
export function addNpmWorkspaceTarget(source: string, target: string): { contents: string; changed: boolean; excluded: boolean; } {
  let manifest: { workspaces?: string[] | { packages?: string[] } };
  try { manifest = JSON.parse(source) as typeof manifest; } catch (error) {
    throw new TypeError(`package.json is not valid JSON: ${(error instanceof Error ? error.message : String(error))}`, { cause: error });
  }
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new TypeError("package.json must contain a root manifest object.");
  }
  let entries;
  let setEntries: (next: string[]) => void;
  if (Array.isArray(manifest.workspaces)) {
    entries = manifest.workspaces;
    setEntries = (next) => { manifest.workspaces = next; };
  } else if (manifest.workspaces === undefined) {
    entries = [];
    setEntries = (next) => { manifest.workspaces = next; };
  } else if (manifest.workspaces && typeof manifest.workspaces === "object" && !Array.isArray(manifest.workspaces)) {
    const workspaces = manifest.workspaces;
    entries = workspaces.packages;
    setEntries = (next) => { workspaces.packages = next; };
  } else {
    throw new TypeError("root package.json workspaces must be a static string array or an object with a packages array.");
  }
  const result = addWorkspaceTarget(entries, target, "root package.json workspaces");
  if (result.excluded || !result.changed) return { contents: source, changed: false, excluded: result.excluded };
  setEntries(result.entries);
  return { contents: `${JSON.stringify(manifest, null, 2)}\n`, changed: true, excluded: false };
}

/** Add a package to a static pnpm workspace list without rewriting unrelated YAML. */
export function addPnpmWorkspaceTarget(source: string, target: string): { contents: string; changed: boolean; excluded: boolean; } {
  let document;
  try { document = parseDocument(source); } catch (error) {
    throw new TypeError(`pnpm-workspace.yaml is invalid: ${(error instanceof Error ? error.message : String(error))}`, { cause: error });
  }
  const config = document.toJS() as { packages?: string[] } | null;
  const result = addWorkspaceTarget(config?.packages, target, "pnpm-workspace.yaml packages");
  if (result.excluded || !result.changed) return { contents: source, changed: false, excluded: result.excluded };
  document.set("packages", result.entries);
  return { contents: document.toString(), changed: true, excluded: false };
}
