import fs from "node:fs";
import path from "node:path";

import ts from "typescript";

import { normalizeRepositoryTarget, observeRepositoryPath } from "#src/features/repository/infrastructure/adapters/out/inspect-path.js";

export function sourceLocation(sourceFile, node, filename) {
  const position = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
  return {
    file: filename.replaceAll(path.sep, "/"),
    line: position.line + 1,
    column: position.character + 1,
  };
}

function scriptKind(filename) {
  if (/\.tsx$/i.test(filename)) return ts.ScriptKind.TSX;
  if (/\.jsx$/i.test(filename)) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/i.test(filename)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

export function createSourceLoader({ root, sources = new Map() }) {
  const absoluteRoot = path.resolve(root);
  const parsed = new Map();
  const supplied = new Map();
  for (const [filename, contents] of sources instanceof Map ? sources : []) {
    const absolute = path.normalize(normalizeRepositoryTarget(absoluteRoot, path.isAbsolute(filename) ? filename : path.resolve(absoluteRoot, filename)));
    supplied.set(absolute, contents);
  }

  function load(filename) {
    const absolute = path.normalize(normalizeRepositoryTarget(absoluteRoot, path.isAbsolute(filename) ? filename : path.resolve(absoluteRoot, filename)));
    if (parsed.has(absolute)) return parsed.get(absolute);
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
    if (sourceFile.parseDiagnostics.length > 0) {
      const diagnostic = sourceFile.parseDiagnostics[0];
      const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, " ");
      const location = diagnostic.start === undefined
        ? ""
        : ` at ${absolute}:${sourceFile.getLineAndCharacterOfPosition(diagnostic.start).line + 1}`;
      throw new SyntaxError(`Unable to parse ${absolute}${location}: ${message}`);
    }
    const module = { file: absolute, sourceFile, contents, exports: null, declarations: null, imports: null, typedefs: null };
    parsed.set(absolute, module);
    return module;
  }

  return { load, parsed };
}

export function isExported(node) {
  return Boolean(node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword));
}

export function bindingNames(name) {
  if (ts.isIdentifier(name)) return [name.text];
  if (ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)) {
    return name.elements.flatMap((element) => ts.isOmittedExpression(element) ? [] : bindingNames(element.name));
  }
  return [];
}

export function staticName(node) {
  return ts.isIdentifier(node) || ts.isStringLiteralLike(node) ? node.text : null;
}

export function returnedExpressions(body) {
  if (!body) return [];
  if (!ts.isBlock(body)) return [body];
  const expressions = [];
  const visit = (node) => {
    if (ts.isReturnStatement(node)) expressions.push(node.expression);
    else if (!ts.isFunctionLike(node) && !ts.isClassLike(node)) ts.forEachChild(node, visit);
  };
  visit(body);
  return expressions;
}
