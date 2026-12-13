import path from "node:path";

import { AST_NODE_TYPES } from "@typescript-eslint/utils";

import { type Context, type Node, ruleSettings } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.js";
import { resolveStateFile } from "#src/features/analysis/infrastructure/eslint/state-contract-settings.js";
import { classifyTestFile } from "#src/features/repository/observations.js";

import type { TSESLint, TSESTree } from "@typescript-eslint/utils";

type ResolvedState = ReturnType<typeof resolveStateFile>;
export type State = ResolvedState & {
  reference: NonNullable<ResolvedState["reference"]>;
  readonly effectMetadata: NonNullable<ResolvedState["effectMetadata"]>;
};

// The lazy metadata getter resolves exactly when the file has a reference.
function hasReference(state: ResolvedState): state is State {
  return !!state.reference;
}

export function stateContext(context: Context): State | null {
  const settings = ruleSettings(context);
  if (!settings.portableScopes && (!settings.architecture || !settings.paths?.features)) return null;
  const cwd = context.cwd ?? process.cwd();
  const raw = context.physicalFilename ?? context.filename;
  if (!raw || raw.startsWith("<")) return null;
  const filename = path.resolve(cwd, raw);
  if (classifyTestFile(filename, settings, cwd)) return null;
  const state = resolveStateFile({ settings, cwd, filename });
  return hasReference(state) ? state : null;
}

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && "type" in value &&
    typeof value.type === "string" && Object.hasOwn(AST_NODE_TYPES, value.type);
}

export function* childNodes(node: Node): Generator<Node> {
  const fields: [string, unknown][] = Object.entries(node);
  for (const [key, value] of fields) {
    if (key === "parent") continue;
    if (Array.isArray(value)) {
      for (const item of value) if (isNode(item)) yield item;
    } else if (isNode(value)) yield value;
  }
}

export type Input = Node | null | undefined;
export type Callable = TSESTree.FunctionDeclaration | TSESTree.FunctionExpression | TSESTree.ArrowFunctionExpression;

export function isCallable(node: Input): node is Callable {
  return node?.type === AST_NODE_TYPES.FunctionDeclaration || node?.type === AST_NODE_TYPES.FunctionExpression || node?.type === AST_NODE_TYPES.ArrowFunctionExpression;
}

export function variableFor(node: Input, context: Context): TSESLint.Scope.Variable | null {
  if (node?.type !== AST_NODE_TYPES.Identifier) return null;
  let scope: TSESLint.Scope.Scope | null = context.sourceCode.getScope(node);
  while (scope) {
    const variable = scope.set.get(node.name);
    if (variable) return variable;
    scope = scope.upper;
  }
  return null;
}

export function propertyName(node: TSESTree.MemberExpression): string | null {
  if (!node.computed) return node.property.name;
  return node.property.type === AST_NODE_TYPES.Literal && typeof node.property.value === "string" ? node.property.value : null;
}

export function bindingName(node: TSESTree.Property): string | null {
  if (!node.computed && node.key.type === AST_NODE_TYPES.Identifier) return node.key.name;
  return node.key.type === AST_NODE_TYPES.Literal && typeof node.key.value === "string" ? node.key.value : null;
}

export function unwrap(node: Node): Node;
export function unwrap(node: Input): Input;
export function unwrap(node: Input): Input {
  while (node) {
    switch (node.type) {
      case AST_NODE_TYPES.TSAsExpression:
      case AST_NODE_TYPES.TSSatisfiesExpression:
      case AST_NODE_TYPES.TSTypeAssertion:
      case AST_NODE_TYPES.TSNonNullExpression:
      case AST_NODE_TYPES.ChainExpression:
        node = node.expression;
        break;
      case AST_NODE_TYPES.AwaitExpression:
        node = node.argument;
        break;
      default:
        return node;
    }
  }
  return node;
}
