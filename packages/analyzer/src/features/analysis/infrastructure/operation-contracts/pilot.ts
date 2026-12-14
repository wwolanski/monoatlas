import ts from "typescript";

import type { SourceContext } from "#src/features/analysis/infrastructure/operation-contracts/source-context.types.js";
interface WorkflowEntry { file: string; mutations: string[]; operations: string[] }
interface SuppressionEntry { file: string; rules: string[] }
type PilotEntry = WorkflowEntry | SuppressionEntry | { file: string; keys: string[]; writer: string };
type Point = { line: number; column: number };

const text = (node: ts.Node) => ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node) ? node.text : null;
const unwrap = (node: ts.Node) => {
  while (node && (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node))) node = node.expression;
  return node;
};
const property = (node: ts.Node) => ts.isPropertyAccessExpression(node) ? node.name.text :
  ts.isElementAccessExpression(node) ? text(node.argumentExpression) : null;
const callName = (node: ts.CallExpression) => {
  const callee = unwrap(node.expression);
  if (ts.isIdentifier(callee)) return callee.text;
  return ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee) ? property(callee) : null;
};
const loc = (sourceFile: ts.SourceFile, node: ts.Node) => {
  const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
  return { line: line + 1, column: character + 1 };
};
const isUnshadowedGlobal = (identifier: ts.Node, context: SourceContext) => {
  if (!ts.isIdentifier(identifier)) return false;
  const symbol = context.checker?.getSymbolAtLocation(identifier);
  if (identifier.text === "globalThis" && symbol?.name === "globalThis" && !symbol.declarations?.length) return true;
  return Boolean(symbol?.declarations?.length && symbol.declarations.every((declaration) => {
    const sourceFile = declaration.getSourceFile();
    return sourceFile.isDeclarationFile && /\/typescript\/lib\/lib\.[^/]+\.d\.ts$/.test(sourceFile.fileName.replaceAll("\\", "/"));
  }));
};
const isStorageReceiver = (node: ts.Node, context: SourceContext) => {
  node = unwrap(node);
  if (ts.isIdentifier(node) && node.text === "localStorage") return isUnshadowedGlobal(node, context);
  if (!ts.isPropertyAccessExpression(node) && !ts.isElementAccessExpression(node)) return false;
  if (property(node) !== "localStorage") return false;
  const root = unwrap(node.expression);
  return ts.isIdentifier(root) && ["window", "globalThis", "self"].includes(root.text) && isUnshadowedGlobal(root, context);
};
const sourcePath = (context: SourceContext) => context.relative(context.sourceFile.fileName);

function collectPreferences(context: SourceContext) {
  const sourceFile = context.sourceFile;
  const writes: (Point & { key: string | null; operation: string })[] = [];
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && callName(node) === "setItem") {
      const callee = unwrap(node.expression);
      if ((ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) && isStorageReceiver(callee.expression, context)) {
        const key = node.arguments[0] ? text(unwrap(node.arguments[0])) : null;
        writes.push({ key, operation: "Storage.setItem", ...loc(sourceFile, node) });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return { file: sourcePath(context), writes };
}

function collectWorkflows(entry: WorkflowEntry, context: SourceContext) {
  const sourceFile = context.sourceFile;
  const mutations = new Set(entry.mutations);
  const operations = new Set(entry.operations);
  const workflows: (Point & { mutation: string; nextOperation: string })[] = [];
  const hasSymbolReference = (node: ts.Node, symbol: ts.Symbol | null) => {
    let found = false;
    function visit(child: ts.Node) {
      if (ts.isIdentifier(child) && context.checker?.getSymbolAtLocation(child) === symbol) found = true;
      if (!found) ts.forEachChild(child, visit);
    }
    if (symbol) visit(node);
    return found;
  };
  const resultSymbol = (call: ts.CallExpression) => {
    let initializer = call.parent;
    if (ts.isAwaitExpression(initializer)) initializer = initializer.parent;
    if (!ts.isVariableDeclaration(initializer) || !ts.isIdentifier(initializer.name)) return null;
    return context.checker?.getSymbolAtLocation(initializer.name) ?? null;
  };
  const dependsOnResult = (call: ts.CallExpression, symbol: ts.Symbol | null) => {
    if (!symbol) return false;
    if (call.arguments.some((argument) => hasSymbolReference(argument, symbol))) return true;
    let child: ts.Node = call;
    for (let parent = call.parent; parent; child = parent, parent = parent.parent) {
      if (ts.isIfStatement(parent) && (child === parent.thenStatement || child === parent.elseStatement) && hasSymbolReference(parent.expression, symbol)) return true;
      if (ts.isConditionalExpression(parent) && (child === parent.whenTrue || child === parent.whenFalse) && hasSymbolReference(parent.condition, symbol)) return true;
      if (parent === sourceFile) break;
    }
    return false;
  };
  function visitFunction(node: ts.Node) {
    const calls: ts.CallExpression[] = [];
    function findCalls(child: ts.Node) {
      if (child !== node && (ts.isFunctionLike(child) || ts.isClassLike(child))) return;
      if (ts.isCallExpression(child)) calls.push(child);
      ts.forEachChild(child, findCalls);
    }
    findCalls(node);
    for (let i = 0; i < calls.length; i += 1) {
      const mutation = calls[i];
      const mutationName = callName(mutation);
      if (!mutationName || !mutations.has(mutationName)) continue;
      const symbol = resultSymbol(mutation);
      for (const next of calls.slice(i + 1)) {
        const nextName = callName(next);
        if (!nextName || !operations.has(nextName) || !dependsOnResult(next, symbol)) continue;
        workflows.push({ mutation: mutationName, nextOperation: nextName, ...loc(sourceFile, next) });
        break;
      }
    }
  }
  function visit(node: ts.Node) {
    if (ts.isFunctionLike(node) && "body" in node && node.body) visitFunction(node);
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return { file: sourcePath(context), workflows };
}

function collectSuppressions(entry: SuppressionEntry, context: SourceContext) {
  const sourceFile = context.sourceFile;
  const source = sourceFile.text;
  const directives = [];
  const comments = [];
  const scanner = ts.createScanner(sourceFile.languageVersion, false, sourceFile.languageVariant, source);
  for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
    if (kind === ts.SyntaxKind.SingleLineCommentTrivia || kind === ts.SyntaxKind.MultiLineCommentTrivia) {
      comments.push({ pos: scanner.getTokenPos(), end: scanner.getTextPos() });
    }
  }
  for (const [index, range] of comments.entries()) {
    const comment = source.slice(range.pos, range.end);
    const directive = comment.match(/^\/(?:\/|\*)\s*eslint-disable(?:-next-line|-line)?\s+([^\n*]+)/);
    const tsDirective = comment.match(/^\/(?:\/|\*)\s*@ts-(expect-error|ignore)\b(?:\s*:?[ \t]*([^\n*]+))?/);
    if (!directive && !tsDirective) continue;
    const [checkText = "", inlineReason = ""] = directive?.[1].split(/\s+--\s+/, 2) ?? [];
    const checks = directive ? checkText.split(",").map((value) => value.trim()).filter((value) => entry.rules.includes(value)) : [`@ts-${tsDirective?.[1]}`].filter((value) => entry.rules.includes(value));
    if (!checks.length) continue;
    for (const check of checks) {
      const at = range.pos;
      const previous = comments[index - 1];
      const next = comments[index + 1];
      const before = previous && /^[ \t]*\r?\n?[ \t]*$/.test(source.slice(previous.end, at)) && previous;
      const after = next && /^[ \t]*\r?\n?[ \t]*$/.test(source.slice(range.end, next.pos)) && next;
      const adjacent = [before, after].filter((item) => !!item).map((candidate) => source.slice(candidate.pos, candidate.end))
        .find((value) => !/eslint-disable|@ts-(?:expect-error|ignore)/.test(value));
      const reason = inlineReason.trim() || tsDirective?.[2]?.trim() ||
        adjacent?.replace(/\/\*|\*\/|\/\//g, "").trim() || "";
      const position = sourceFile.getLineAndCharacterOfPosition(at);
      directives.push({ directive: comment.trim(), check, reason: reason || null, line: position.line + 1, column: position.character + 1 });
    }
  }
  return { file: sourcePath(context), production: !context.testOnly && !/(^|\/)(tests?|__tests__|fixtures?)(\/|\.)|\.(test|spec)\./i.test(sourcePath(context)), directives };
}

export function collectPilotFacts(ruleId: string, entry: PilotEntry, context: SourceContext): Record<string, unknown> {
  if (ruleId === "BOUNDARY-068") return collectPreferences(context);
  if (ruleId === "PLACEMENT-005" && "mutations" in entry) return collectWorkflows(entry, context);
  if (ruleId === "QUALITY-003" && "rules" in entry) return collectSuppressions(entry, context);
  return {};
}
