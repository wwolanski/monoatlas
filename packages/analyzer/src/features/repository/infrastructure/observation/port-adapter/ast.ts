import fs from "node:fs";
import path from "node:path";

import ts from "typescript";

import { normalizeRepositoryTarget, observeRepositoryPath } from "#src/features/repository/infrastructure/observation/inspect-path.js";
import type { SourceModule } from "#src/features/repository/infrastructure/observation/port-adapter/ast.types.js";

export function sourceLocation(sourceFile: ts.SourceFile, node: ts.Node, filename: string): { file: string; line: number; column: number; } {
  const position = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
  return {
    file: filename.replaceAll(path.sep, "/"),
    line: position.line + 1,
    column: position.character + 1,
  };
}

function scriptKind(filename: string) {
  if (/\.tsx$/i.test(filename)) return ts.ScriptKind.TSX;
  if (/\.jsx$/i.test(filename)) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/i.test(filename)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

const supportedSourceFile = (filename: string) => /\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/i.test(filename);

export function createSourceLoader({ root, sources = new Map<string, string>() }: { root: string; sources?: ReadonlyMap<string, string> }): { load: (filename: string) => SourceModule | null; parsed: Map<string, SourceModule | null>; } {
  const absoluteRoot = path.resolve(root);
  const parsed = new Map<string, SourceModule | null>();
  const supplied = new Map<string, string>();
  const provided: ReadonlyMap<string, string> = sources instanceof Map ? sources : new Map<string, string>();
  for (const [filename, contents] of provided) {
    const absolute = path.normalize(normalizeRepositoryTarget(absoluteRoot, path.isAbsolute(filename) ? filename : path.resolve(absoluteRoot, filename)));
    supplied.set(absolute, contents);
  }

  function load(filename: string) {
    const absolute = path.normalize(normalizeRepositoryTarget(absoluteRoot, path.isAbsolute(filename) ? filename : path.resolve(absoluteRoot, filename)));
    if (parsed.has(absolute)) return parsed.get(absolute) ?? null;
    if (!supportedSourceFile(absolute)) {
      parsed.set(absolute, null);
      return null;
    }
    let contents = supplied.get(absolute);
    const observation = observeRepositoryPath(absoluteRoot, absolute);
    if (observation.exists && observation.kind !== "file") {
      parsed.set(absolute, null);
      return null;
    }
    if (contents === undefined) {
      if (!observation.exists) {
        parsed.set(absolute, null);
        return null;
      }
      contents = fs.readFileSync(absolute, "utf8");
    }
    const sourceFile = ts.createSourceFile(absolute, contents, ts.ScriptTarget.Latest, true, scriptKind(absolute));
    const diagnostic = (sourceFile as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics?.[0];
    if (diagnostic) {
      const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, " ");
      const location = diagnostic.start === undefined
        ? ""
        : ` at ${absolute}:${sourceFile.getLineAndCharacterOfPosition(diagnostic.start).line + 1}`;
      throw new SyntaxError(`Unable to parse ${absolute}${location}: ${message}`);
    }
    const module = { file: absolute, sourceFile, contents };
    parsed.set(absolute, module);
    return module;
  }

  return { load, parsed };
}

export function isExported(node: ts.Node): boolean {
  return Boolean(ts.canHaveModifiers(node) && ts.getModifiers(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword));
}

export function bindingNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  if (ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)) {
    return name.elements.flatMap((element) => ts.isOmittedExpression(element) ? [] : bindingNames(element.name));
  }
  return [];
}

export function staticName(node: ts.Node): string | null {
  return ts.isIdentifier(node) || ts.isStringLiteralLike(node) ? node.text : null;
}

export function returnedExpressions(body: ts.ConciseBody | undefined): (ts.Expression | undefined)[] {
  if (!body) return [];
  if (!ts.isBlock(body)) return [body];
  const expressions: (ts.Expression | undefined)[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isReturnStatement(node)) expressions.push(node.expression);
    else if (!ts.isFunctionLike(node) && !ts.isClassLike(node)) ts.forEachChild(node, visit);
  };
  visit(body);
  return expressions;
}
