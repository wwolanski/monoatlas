import path from "node:path";

import { AST_NODE_TYPES, type TSESTree } from "@typescript-eslint/utils";

import { stateContext } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.js";
import type { Rule } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import { evaluateUiPolicyEffect } from "#src/features/architecture/index.js";

type Callable = TSESTree.FunctionDeclaration | TSESTree.FunctionExpression | TSESTree.ArrowFunctionExpression;
type NamedCallable = { name: string; callable: Callable; declaration: TSESTree.Node };

function walk(node: TSESTree.Node, visit: (node: TSESTree.Node) => void): void {
  visit(node);
  for (const [key, value] of Object.entries(node)) {
    if (key === "parent") continue;
    if (Array.isArray(value)) {
      for (const child of value) if (isNode(child)) walk(child, visit);
    } else if (isNode(value)) walk(value, visit);
  }
}

function isNode(value: unknown): value is TSESTree.Node {
  return typeof value === "object" && value !== null && "type" in value && typeof (value as { type?: unknown }).type === "string";
}

function namedCallable(node: TSESTree.Node): NamedCallable | null {
  if (node.type === AST_NODE_TYPES.FunctionDeclaration && node.id) {
    return { name: node.id.name, callable: node, declaration: node };
  }
  if (node.type === AST_NODE_TYPES.VariableDeclarator && node.id.type === AST_NODE_TYPES.Identifier && node.init &&
      (node.init.type === AST_NODE_TYPES.ArrowFunctionExpression || node.init.type === AST_NODE_TYPES.FunctionExpression)) {
    return { name: node.id.name, callable: node.init, declaration: node };
  }
  return null;
}

function memberName(node: TSESTree.Node): string | null {
  if (node.type !== AST_NODE_TYPES.MemberExpression || node.computed) return null;
  return node.property.type === AST_NODE_TYPES.Identifier ? node.property.name : null;
}

function identifier(node: TSESTree.Node | null | undefined): string | null {
  return node?.type === AST_NODE_TYPES.Identifier ? node.name : null;
}

function isCallable(node: TSESTree.Node | null | undefined): node is Callable {
  return node?.type === AST_NODE_TYPES.ArrowFunctionExpression || node?.type === AST_NODE_TYPES.FunctionExpression || node?.type === AST_NODE_TYPES.FunctionDeclaration;
}

function staticProperty(node: TSESTree.MemberExpression): string | null {
  if (!node.computed && node.property.type === AST_NODE_TYPES.Identifier) return node.property.name;
  return node.computed && node.property.type === AST_NODE_TYPES.Literal && typeof node.property.value === "string" ? node.property.value : null;
}

function mapperJoin(functionNode: Callable): boolean {
  let detected = false;
  walk(functionNode.body, (node) => {
    if (detected || node.type !== AST_NODE_TYPES.CallExpression || memberName(node.callee) !== "map") return;
    if (node.callee.type !== AST_NODE_TYPES.MemberExpression) return;
    const mapCollection = identifier(node.callee.object);
    if (!mapCollection) return;
    const mapCallback = node.arguments[0];
    if (!isCallable(mapCallback)) return;
    const mapParam = identifier(mapCallback.params[0]);
    if (!mapParam) return;
    let hasRecord = false;
    let hasFallback = false;
    let keyedFind = false;
    walk(mapCallback.body, (inside) => {
      if (inside.type === AST_NODE_TYPES.ObjectExpression) {
        hasRecord = true;
        walk(inside, (field) => {
          if (field.type === AST_NODE_TYPES.LogicalExpression && ["??", "||"].includes(field.operator)) hasFallback = true;
        });
      }
      if (inside.type !== AST_NODE_TYPES.CallExpression || memberName(inside.callee) !== "find") return;
      if (inside.callee.type !== AST_NODE_TYPES.MemberExpression) return;
      const findCollection = identifier(inside.callee.object);
      const callback = inside.arguments[0];
      if (!isCallable(callback)) return;
      const foundParam = identifier(callback.params[0]);
      if (!foundParam || !findCollection || findCollection === mapCollection || findCollection === mapParam) return;
      walk(callback.body, (comparison) => {
        if (comparison.type !== AST_NODE_TYPES.BinaryExpression || comparison.operator !== "===") return;
        const left = comparison.left;
        const right = comparison.right;
        if (left.type !== AST_NODE_TYPES.MemberExpression || right.type !== AST_NODE_TYPES.MemberExpression) return;
        const leftRoot = identifier(left.object);
        const rightRoot = identifier(right.object);
        const leftKey = staticProperty(left);
        const rightKey = staticProperty(right);
        if (leftKey && rightKey && ((leftRoot === mapParam && rightRoot === foundParam) || (rightRoot === mapParam && leftRoot === foundParam))) keyedFind = true;
      });
    });
    detected = hasRecord && hasFallback && keyedFind;
  });
  return detected;
}

function isIntlConstructor(node: TSESTree.Node, aliases: ReadonlySet<string> = new Set()): boolean {
  if (node.type === AST_NODE_TYPES.MemberExpression && !node.computed && identifier(node.object) === "Intl" &&
      ["NumberFormat", "DateTimeFormat"].includes(memberName(node) ?? "")) return true;
  if (node.type === AST_NODE_TYPES.Identifier && aliases.has(node.name)) return true;
  return false;
}

function formatterBody(callable: Callable): boolean {
  const aliases = new Set<string>();
  const instances = new Map<string, TSESTree.Node>();
  walk(callable.body, (node) => {
    if (node.type === AST_NODE_TYPES.VariableDeclarator && node.id.type === AST_NODE_TYPES.Identifier && node.init) {
      if (isIntlConstructor(node.init)) aliases.add(node.id.name);
      instances.set(node.id.name, node.init);
    }
  });
  let found = false;
  walk(callable.body, (node) => {
    if (found || node.type !== AST_NODE_TYPES.CallExpression || memberName(node.callee) !== "format" ||
        node.callee.type !== AST_NODE_TYPES.MemberExpression) return;
    const receiver = node.callee.object;
    if (receiver.type === AST_NODE_TYPES.NewExpression && isIntlConstructor(receiver.callee, aliases)) found = true;
    if (receiver.type === AST_NODE_TYPES.Identifier) {
      const declaration = instances.get(receiver.name) ?? null;
      if (declaration?.type === AST_NODE_TYPES.NewExpression && isIntlConstructor(declaration.callee, aliases)) found = true;
    }
  });
  return found;
}

function enclosingCallable(node: TSESTree.Node): TSESTree.Node | null {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if ([AST_NODE_TYPES.FunctionDeclaration, AST_NODE_TYPES.FunctionExpression, AST_NODE_TYPES.ArrowFunctionExpression].includes(parent.type)) return parent;
  }
  return null;
}

function callableName(node: TSESTree.Node): string | null {
  if (node.type === AST_NODE_TYPES.FunctionDeclaration) return node.id?.name ?? null;
  const parent = node.parent;
  return parent?.type === AST_NODE_TYPES.VariableDeclarator && parent.id.type === AST_NODE_TYPES.Identifier
    ? parent.id.name : null;
}

function isJsxExpressionUse(node: TSESTree.Node): boolean {
  let jsx = false;
  for (let parent: TSESTree.Node | undefined = node.parent; parent; parent = parent.parent) {
    if (parent.type === AST_NODE_TYPES.JSXExpressionContainer) jsx = true;
    if (jsx && [AST_NODE_TYPES.FunctionDeclaration, AST_NODE_TYPES.FunctionExpression, AST_NODE_TYPES.ArrowFunctionExpression].includes(parent.type)) return true;
  }
  return false;
}

function definitions(context: Parameters<NonNullable<Rule["create"]>>[0], node: TSESTree.Node): NamedCallable[] {
  const found: NamedCallable[] = [];
  let scope: ReturnType<typeof context.sourceCode.getScope> | null = context.sourceCode.getScope(node);
  while (scope) {
    const variable = scope.set.get(identifier((node as TSESTree.CallExpression).callee) ?? "");
    for (const definition of variable?.defs ?? []) {
      if (definition.node && isNode(definition.node)) {
        const candidate = namedCallable(definition.node);
        if (candidate) found.push(candidate);
      }
    }
    scope = scope.upper;
  }
  return found;
}

function createRule(ruleId: "PLACEMENT-006" | "PLACEMENT-007"): Rule {
  const mapper = ruleId === "PLACEMENT-006";
  const message = mapper
    ? "This function joins collections by a static key, applies fallback values, and builds records consumed by this view. Move it to the selected UI mapper directory ({{target}}) and pass it plain data."
    : "This function uses Intl.NumberFormat or Intl.DateTimeFormat to create text consumed by this view. Move it to the selected UI formatter directory ({{target}}) and pass it plain values.";
  return {
    meta: { type: "problem", schema: [], docs: { description: message }, messages: { responsibility: message } },
    create(context) {
      const state = stateContext(context);
      if (!state?.reference || state.node?.role !== "ui" || ["mapper", "formatter"].includes(state.node.uiRole ?? "")) return {};
      const effect = state.effectMetadata.effects.find(({ definitionId }) => definitionId === "ui-model-placement") ?? null;
      const choice = effect?.parameters[mapper ? "mappers" : "formatters"];
      if (!effect || choice !== "directory") return {};
      const uiModel = state.reference.nodes.find((entry) => entry.owner === state.node?.owner && entry.nodeId === "feature.ui-model");
      if (!uiModel) return {};
      const target = `${uiModel.path}/${mapper ? "mappers" : "formatters"}`;
      const filePath = path.relative(path.resolve(state.cwd, state.settings.root ?? "."), state.filename).split(path.sep).join("/");
      const uiRole = mapper ? "mapper" as const : "formatter" as const;
      const candidateNode = { ...state.node, uiRole };
      const evaluation = evaluateUiPolicyEffect(effect, { reference: state.reference, node: candidateNode, path: filePath });
      if (evaluation.permission !== "forbidden") return {};
      const reported = new Set<TSESTree.Node>();
      return {
        CallExpression(node) {
          if (node.callee.type !== AST_NODE_TYPES.Identifier || !isJsxExpressionUse(node)) return;
          const owner = enclosingCallable(node);
          if (!owner || !/^[A-Z]/.test(callableName(owner) ?? "")) return;
          for (const definition of definitions(context, node)) {
            const detected = mapper ? mapperJoin(definition.callable) : formatterBody(definition.callable);
            if (!detected || reported.has(definition.declaration)) continue;
            reported.add(definition.declaration);
            context.report({ node: definition.declaration, messageId: "responsibility", data: { target } });
          }
        },
      };
    },
  };
}

export const uiTransformPlacementRules = Object.freeze({
  "ui-view-mapper-responsibility": createRule("PLACEMENT-006"),
  "ui-view-formatter-responsibility": createRule("PLACEMENT-007"),
});
