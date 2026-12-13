import path from "node:path";

import { AST_NODE_TYPES } from "@typescript-eslint/utils";

import { bindingName, childNodes, isCallable, propertyName, stateContext } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.js";
import type { Callable } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.types.js";
import type { Node, Rule } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import { evaluateUiPolicyEffect } from "#src/features/architecture/index.js";

const hookName = (name: unknown) => typeof name === "string" && /^use[A-Z0-9]/.test(name);

function functionName(node: Callable) {
  if (node.id?.type === AST_NODE_TYPES.Identifier) return node.id.name;
  if (node.type === AST_NODE_TYPES.ArrowFunctionExpression || node.type === AST_NODE_TYPES.FunctionExpression) {
    const parent = node.parent;
    if (parent?.type === AST_NODE_TYPES.VariableDeclarator && parent.id.type === AST_NODE_TYPES.Identifier) return parent.id.name;
    if (parent?.type === AST_NODE_TYPES.AssignmentExpression && parent.left.type === AST_NODE_TYPES.Identifier) return parent.left.name;
    if (parent?.type === AST_NODE_TYPES.Property) return bindingName(parent);
  }
  return null;
}

function exported(node: Node) {
  let current: Node | undefined = node;
  while (current && !["FunctionDeclaration", "VariableDeclarator", "ExportDefaultDeclaration"].includes(current.type)) current = current.parent;
  if (current?.type === AST_NODE_TYPES.FunctionDeclaration) current = current.parent;
  else if (current?.type === AST_NODE_TYPES.VariableDeclarator) current = current.parent?.parent;
  return current?.type === AST_NODE_TYPES.ExportNamedDeclaration || current?.type === AST_NODE_TYPES.ExportDefaultDeclaration;
}

function hasHookCall(node: Node, root = node): boolean {
  if (!node || typeof node !== "object") return false;
  if (node !== root && isCallable(node)) return false;
  if (node.type === AST_NODE_TYPES.CallExpression) {
    const callee = node.callee;
    const name = callee.type === AST_NODE_TYPES.Identifier ? callee.name
      : callee.type === AST_NODE_TYPES.MemberExpression ? propertyName(callee)
        : null;
    if (hookName(name)) return true;
  }
  for (const child of childNodes(node)) if (hasHookCall(child, root)) return true;
  return false;
}

function declaredHook(node: Callable) {
  const name = functionName(node);
  if (hookName(name)) return true;
  if (typeof name === "string" && /^[A-Z]/.test(name)) return false;
  return exported(node) && hasHookCall(node.body ?? node, node);
}

const rule: Rule = {
  meta: {
    type: "problem",
    schema: [],
    docs: { description: "Place recognized feature presentation hooks in the feature's ui/hooks directory." },
    messages: {
      directory: "This custom presentation hook is outside the feature's ui/hooks directory. Move it into that directory; keep state bindings in their named state folders.",
    },
  },
  create(context) {
    const state = stateContext(context);
    if (!state) return {};
    const reference = state.reference;
    if (!reference) return {};
    const effect = state.effectMetadata.effects.find(({ definitionId }) => definitionId === "ui-hook-placement") ?? null;
    const ui = reference.nodes.find((node) => node.nodeId === "feature.ui");
    const filePath = path.relative(path.resolve(state.settings.root ?? state.cwd), state.filename).split(path.sep).join("/");
    const evaluation = evaluateUiPolicyEffect(effect, {
      reference, node: state.node ?? ui, path: filePath, facts: { recognizedHook: true },
    });
    if (evaluation.permission !== "forbidden" || typeof effect?.parameters.placement !== "string") return {};
    const messageId = effect.parameters.placement;
    return {
      FunctionDeclaration(node) { if (declaredHook(node)) context.report({ node, messageId }); },
      ExportDefaultDeclaration(node) {
        if (isCallable(node.declaration) && node.declaration.type !== AST_NODE_TYPES.FunctionDeclaration && declaredHook(node.declaration)) {
          context.report({ node: node.declaration, messageId });
        }
      },
      VariableDeclarator(node) {
        if (isCallable(node.init) && declaredHook(node.init)) {
          context.report({ node: node.id, messageId });
        }
      },
      Property(node) {
        if (isCallable(node.value) && declaredHook(node.value)) {
          context.report({ node: node.key, messageId });
        }
      },
    };
  },
};

export default rule;
