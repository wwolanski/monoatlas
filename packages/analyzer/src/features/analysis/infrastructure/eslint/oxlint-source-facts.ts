import fs from "node:fs";

import { parseForESLint } from "@typescript-eslint/parser";
import { AST_NODE_TYPES, type TSESTree } from "@typescript-eslint/utils";

interface Span { offset?: number; length?: number; line?: number; column?: number }

// Oxlint 1.96 uses a single code for opposite findings and exposes no message ID.
// The provider can also resolve aliases of any that syntax alone cannot identify.
export function sourceTypeFacts(message: string): { missingAwait: boolean; assertionToAny: boolean } {
  return {
    missingAwait: message === "Returning an awaited promise is required in this context.",
    assertionToAny: message === "Unsafe assertion to `any` detected.",
  };
}

/** Parse only files with ambiguous provider findings. No project or semantic services are created. */
function syntax(file: string, text: string) {
  const { ast, scopeManager, visitorKeys } = parseForESLint(text, {
    filePath: file, range: true, sourceType: "module", project: false, jsx: /\.(?:[jt]sx|m?js)$/i.test(file),
  });
  const globals = new Set(scopeManager.globalScope?.through.map(reference => reference.identifier.range[0]));
  const declarations = new Set<number>();
  const forwardedTypes = new Set<number>();
  const requests: { start: number; end: number; global: boolean }[] = [];
  function visit(node: TSESTree.Node) {
    if (node.type === AST_NODE_TYPES.JSXAttribute && node.name.type === AST_NODE_TYPES.JSXIdentifier &&
        node.name.name === "type" && node.value?.type === AST_NODE_TYPES.JSXExpressionContainer) {
      const { expression } = node.value;
      if (expression.type === AST_NODE_TYPES.MemberExpression ||
          expression.type === AST_NODE_TYPES.Identifier && expression.name !== "undefined") {
        forwardedTypes.add(node.range[0]);
      }
    }
    if (node.type === AST_NODE_TYPES.ExportNamedDeclaration && node.declaration?.type === AST_NODE_TYPES.VariableDeclaration) {
      declarations.add(node.declaration.range[0]);
    }
    if ((node.type === AST_NODE_TYPES.CallExpression || node.type === AST_NODE_TYPES.NewExpression) &&
        node.callee.type === AST_NODE_TYPES.Identifier && ["fetch", "Request"].includes(node.callee.name)) {
      requests.push({ start: node.range[0], end: node.range[1], global: globals.has(node.callee.range[0]) });
    }
    for (const key of visitorKeys[node.type] ?? []) {
      const value: unknown = Reflect.get(node, key);
      for (const child of Array.isArray(value) ? value : [value]) if (child) visit(child as TSESTree.Node);
    }
  }
  visit(ast);
  return { declarations, requests, forwardedTypes };
}

export function sourceFacts(): (file: string, id: string, span: Span) => {
  line: number; column: number; endLine: number; endColumn: number; directExport?: boolean; globalRequest?: boolean; forwardedType?: boolean;
} {
  const cache = new Map<string, { bytes: Buffer; syntax?: ReturnType<typeof syntax> }>();
  return (file: string, id: string, span: Span) => {
    const { offset, length } = span;
    if (!cache.has(file)) cache.set(file, { bytes: fs.readFileSync(file) });
    const data = cache.get(file)!;
    if (offset === undefined || length === undefined || !Number.isInteger(offset) || !Number.isInteger(length) ||
        offset < 0 || length < 0 || offset + length > data.bytes.length) throw new Error("Invalid Oxlint source span for " + file);
    // Oxlint offsets and columns count UTF-8 bytes; consumers use UTF-16 columns.
    const before = data.bytes.subarray(0, offset).toString();
    const newline = /\r\n|[\r\n\u2028\u2029]/u;
    const prefix = before.split(newline);
    const lines = data.bytes.subarray(offset, offset + length).toString().split(newline);
    const column = prefix[prefix.length - 1].length + 1;
    const coordinates = { line: prefix.length, column, endLine: prefix.length + lines.length - 1,
      endColumn: (lines.length === 1 ? column : 1) + lines[lines.length - 1].length };
    if (id !== "QUALITY-007" && id !== "API-026" && id !== "REACT-040") return coordinates;
    const position = before.length;
    data.syntax ??= syntax(file, data.bytes.toString());
    const request = data.syntax.requests.findLast(item => item.start <= position && item.end > position);
    return { ...coordinates, directExport: data.syntax.declarations.has(position), globalRequest: request?.global,
      forwardedType: data.syntax.forwardedTypes.has(position) };
  };
}
