import ts from "typescript";

import type { Binding } from "#src/features/repository/infrastructure/observation/fastify-syntax.types.js";

export const identifier = (node: ts.Node | undefined): string | null => node && ts.isIdentifier(node) ? node.text : null;

export function unwrap(node: ts.Node): ts.Node;
export function unwrap(node: ts.Node | undefined | null): ts.Node | undefined | null;
export function unwrap(node: ts.Node | undefined | null): ts.Node | undefined | null {
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) ||
    ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node)) ) node = node.expression;
  return node;
}

export function propertyName(node: ts.Node | undefined): string | null {
  if (!node) return null;
  if (ts.isIdentifier(node) || ts.isStringLiteral(node) || ts.isNumericLiteral(node)) return node.text;
  if (ts.isComputedPropertyName(node) && ts.isStringLiteral(node.expression)) return node.expression.text;
  return null;
}

export class Environment {
  readonly values = new Map<string, Binding>();
  readonly parent: Environment | null;
  readonly scope: string | null;

  constructor(parent: Environment | null = null, scope: string | null = null) {
    this.parent = parent;
    this.scope = scope;
  }

  set(name: string, value: Binding): void { if (name) this.values.set(name, value); }

  get(name: string): Binding | undefined {
    if (!name) return undefined;
    if (this.values.has(name)) return this.values.get(name);
    return this.parent?.get(name);
  }
}
