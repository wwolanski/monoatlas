import path from "node:path";

import { AST_NODE_TYPES, TSESLint } from "@typescript-eslint/utils";

import { sharedRulePass } from "#src/features/analysis/infrastructure/eslint/rules/architecture/shared-rule-pass.js";
import { bindingName, childNodes, isCallable, stateContext, unwrap, variableFor } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.js";
import type { Callable, Input, State } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.types.js";
import { stateImports } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-imports.js";
import type { Imports, Origin } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-imports.types.js";
import type { Context, Node, Rule } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import { evaluateUiPolicyEffect } from "#src/features/architecture/index.js";

import type { TSESTree } from "@typescript-eslint/utils";

const hookName = (name: string | null | undefined) => /^use[A-Z0-9]/.test(name ?? "");

function reactApi(origins: Origin[], names: string[]) {
  return origins.some((origin) => origin.package === "react" && (
    names.includes(origin.name) && !origin.trail?.length ||
    ["*", "default"].includes(origin.name) && origin.trail?.length === 1 && names.includes(origin.trail[0] ?? "")
  ));
}

function enclosingFunction(node: Node) {
  for (let parent = node.parent; parent; parent = parent.parent) if (isCallable(parent)) return parent;
  return null;
}

/** Recognize ordinary declarations and React's memo/forwardRef wrappers, not arbitrary callbacks. */
function functionKind(fn: Callable | null, imports: Imports) {
  if (!fn) return null;
  let name: string | undefined | null = fn.id?.name;
  let current: Node = fn;
  while (!name && current.parent) {
    const parent: Node = current.parent;
    if (["TSAsExpression", "TSSatisfiesExpression", "TSNonNullExpression"].includes(parent.type)) {
      current = parent;
      continue;
    }
    if (parent.type === AST_NODE_TYPES.CallExpression && parent.arguments.some((argument) => argument === current) &&
        reactApi(imports.origins(parent.callee), ["memo", "forwardRef"])) {
      current = parent;
      continue;
    }
    if (parent.type === AST_NODE_TYPES.VariableDeclarator && parent.id.type === AST_NODE_TYPES.Identifier) name = parent.id.name;
    else if (parent.type === AST_NODE_TYPES.Property && !parent.computed) name = bindingName(parent);
    else if (parent.type === AST_NODE_TYPES.ExportDefaultDeclaration) return "component";
    break;
  }
  if (hookName(name)) return "hook";
  return typeof name === "string" && /^[A-Z]/.test(name) ? "component" : null;
}

function returnedValues(body: Node) {
  if (body.type !== AST_NODE_TYPES.BlockStatement) return [body];
  const values: Input[] = [];
  function visit(node: Node) {
    if (!node || isCallable(node)) return;
    if (node.type === AST_NODE_TYPES.ReturnStatement) { values.push(node.argument); return; }
    for (const child of childNodes(node)) visit(child);
  }
  visit(body);
  return values;
}

/** A provider may retain its own vanilla store, without exposing a React setter. */
function retainsOwnStore(call: TSESTree.CallExpression, context: Context, state: State, imports: Imports) {
  let expression: Node = call;
  while (expression.parent && ["TSAsExpression", "TSSatisfiesExpression", "TSNonNullExpression"].includes(expression.parent?.type)) expression = expression.parent;
  const declaration = expression.parent;
  if (declaration?.type !== AST_NODE_TYPES.VariableDeclarator || declaration.id.type !== AST_NODE_TYPES.ArrayPattern ||
      !declaration.id.elements[0] || declaration.id.elements.slice(1).some(Boolean)) return false;

  function ownFactory(expression: Input) {
    const origins = imports.origins(expression);
    return origins.some((origin) => {
      const target = origin.file ? state.nodeFor(origin.file) : null;
      return target?.owner === state.node?.owner && target?.statePolicy && target.statePolicy.module === state.policy?.module &&
        target.statePolicy.engine === "zustand" && target.statePolicy.responsibility === "store" &&
        !(origin.trail ?? []).includes("()");
    });
  }
  function result(expression: Input, seen = new Set<Node>()): boolean {
    expression = unwrap(expression);
    if (!expression || seen.has(expression)) return false;
    const next = new Set([...seen, expression]);
    if (expression.type === AST_NODE_TYPES.CallExpression) return ownFactory(expression.callee);
    if (expression.type === AST_NODE_TYPES.ConditionalExpression) return result(expression.consequent, next) && result(expression.alternate, next);
    if (expression.type !== AST_NODE_TYPES.Identifier) return false;
    const variable = variableFor(expression, context);
    return !variable?.references.some((reference) => reference.isWrite() && !reference.init) &&
      variable?.defs[0]?.type === TSESLint.Scope.DefinitionType.Variable && result(variable.defs[0].node.init, next);
  }
  function initializer(expression: Input, seen = new Set<Node>()): boolean {
    expression = unwrap(expression);
    if (!expression || seen.has(expression)) return false;
    const next = new Set([...seen, expression]);
    if (isCallable(expression)) {
      const values = returnedValues(expression.body);
      return values.length > 0 && values.every((value) => result(value));
    }
    if (ownFactory(expression)) return true;
    if (expression.type !== AST_NODE_TYPES.Identifier) return false;
    const variable = variableFor(expression, context);
    if (variable?.references.some((reference) => reference.isWrite() && !reference.init)) return false;
    const definition = variable?.defs[0];
    if (definition?.type === TSESLint.Scope.DefinitionType.FunctionName) return initializer(definition.node, next);
    return definition?.type === TSESLint.Scope.DefinitionType.Variable && initializer(definition.node.init, next);
  }
  return call.arguments.length === 1 && initializer(call.arguments[0]);
}

function rule(ruleId: string): Rule {
  const descriptions: Record<string, string> = {
    "state-011": "React local state must belong to a recognized component or presentation hook in its assigned UI boundary.",
    "state-012": "Presentation hooks must not own local React state when the selected policy is Components only.",
    "state-013": "A Zustand runtime may use useState only to lazily retain its own store and must not use a React setter.",
  };
  return {
  meta: {
    type: "problem", schema: [],
    docs: { description: descriptions[ruleId] },
    messages: {
      violation: descriptions[ruleId],
    },
  },
  create(context) {
    return sharedRulePass(context, "ui-local-state", (dispatch) => {
      const state = stateContext(context);
      if (!state?.reference) return {};
      const ui = state.reference.nodes.find((node) => node.nodeId === "feature.ui");
      const relative = path.relative(path.resolve(state.cwd, state.settings.root ?? "."), state.filename).split(path.sep).join("/");
      const effectFor = (definitionId: string) => state.effectMetadata.effects.find((effect) => effect.definitionId === definitionId) ?? null;
      const effects = ([
        ["state-011", effectFor("ui-local-state")],
        ["state-012", effectFor("ui-hook-local-state")],
        ["state-013", effectFor("ui-zustand-runtime-state")],
      ] as const).filter(([, effect]) => effect);
      const place = { reference: state.reference, node: state.node ?? ui, path: relative };
      if (!effects.length) return {};
      const imports = stateImports(context, state);
      return {
        CallExpression(node) {
          const origins = imports.origins(node.callee);
          if (!reactApi(origins, ["useState", "useReducer"])) return;
          const api = reactApi(origins, ["useState"]) ? "useState" : "useReducer";
          const kind = functionKind(enclosingFunction(node), imports);
          const runtimeRetention = state.policy?.responsibility === "runtime" && state.policy.engine === "zustand" &&
            api === "useState" ? retainsOwnStore(node, context, state, imports) : false;
          const facts = {
            api,
            functionKind: kind ?? "unrecognized",
            retainsOwnStore: runtimeRetention,
          };
          for (const [ruleId, effect] of effects) {
            const evaluation = evaluateUiPolicyEffect(effect, { ...place, facts });
            if (evaluation.permission === "forbidden") dispatch(ruleId, node);
          }
        },
      };
    }, (id: string, node: Node) => {
      if (id === ruleId) context.report({ node, messageId: "violation" });
    });
  },
  };
}

export const localStateRules = Object.freeze(Object.fromEntries(["state-011", "state-012", "state-013"].map((id) => [id, rule(id)])));
