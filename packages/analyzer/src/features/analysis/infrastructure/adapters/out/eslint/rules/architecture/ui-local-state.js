import path from "node:path";

import { sharedRulePass } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/shared-rule-pass.js";
import { stateContext, unwrap, variableFor } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/state-context.js";
import { stateImports } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/state-imports.js";
import { evaluateUiPolicyEffect } from "#src/features/architecture/domain/ui-policy-contract.js";

const functions = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);
const hookName = (name) => /^use[A-Z0-9]/.test(name ?? "");

function reactApi(origins, names) {
  return origins.some((origin) => origin.package === "react" && (
    names.includes(origin.name) && !origin.trail?.length ||
    ["*", "default"].includes(origin.name) && origin.trail?.length === 1 && names.includes(origin.trail[0])
  ));
}

function enclosingFunction(node) {
  for (let parent = node.parent; parent; parent = parent.parent) if (functions.has(parent.type)) return parent;
  return null;
}

/** Recognize ordinary declarations and React's memo/forwardRef wrappers, not arbitrary callbacks. */
function functionKind(fn, imports) {
  if (!fn) return null;
  let name = fn.id?.name;
  let current = fn;
  while (!name && current.parent) {
    const parent = current.parent;
    if (["TSAsExpression", "TSSatisfiesExpression", "TSNonNullExpression"].includes(parent.type)) {
      current = parent;
      continue;
    }
    if (parent.type === "CallExpression" && parent.arguments.includes(current) &&
        reactApi(imports.origins(parent.callee), ["memo", "forwardRef"])) {
      current = parent;
      continue;
    }
    if (parent.type === "VariableDeclarator" && parent.id.type === "Identifier") name = parent.id.name;
    else if (parent.type === "Property" && !parent.computed) name = parent.key.name ?? parent.key.value;
    else if (parent.type === "ExportDefaultDeclaration") return "component";
    break;
  }
  if (hookName(name)) return "hook";
  return typeof name === "string" && /^[A-Z]/.test(name) ? "component" : null;
}

function returnedValues(body) {
  if (body.type !== "BlockStatement") return [body];
  const values = [];
  function visit(node) {
    if (!node || functions.has(node.type)) return;
    if (node.type === "ReturnStatement") { values.push(node.argument); return; }
    for (const [key, child] of Object.entries(node)) {
      if (key === "parent") continue;
      if (Array.isArray(child)) child.forEach((value) => { if (value?.type) visit(value); });
      else if (child?.type) visit(child);
    }
  }
  visit(body);
  return values;
}

/** A provider may retain its own vanilla store, without exposing a React setter. */
function retainsOwnStore(call, context, state, imports) {
  let expression = call;
  while (["TSAsExpression", "TSSatisfiesExpression", "TSNonNullExpression"].includes(expression.parent?.type)) expression = expression.parent;
  const declaration = expression.parent;
  if (declaration?.type !== "VariableDeclarator" || declaration.id.type !== "ArrayPattern" ||
      !declaration.id.elements[0] || declaration.id.elements.slice(1).some(Boolean)) return false;

  function ownFactory(expression) {
    const origins = imports.origins(expression);
    return origins.some((origin) => {
      const target = origin.file && state.nodeFor(origin.file);
      return target?.owner === state.node.owner && target.statePolicy?.module === state.policy.module &&
        target.statePolicy.engine === "zustand" && target.statePolicy.responsibility === "store" &&
        !(origin.trail ?? []).includes("()");
    });
  }
  function result(expression, seen = new Set()) {
    expression = unwrap(expression);
    if (!expression || seen.has(expression)) return false;
    const next = new Set([...seen, expression]);
    if (expression.type === "CallExpression") return ownFactory(expression.callee);
    if (expression.type === "ConditionalExpression") return result(expression.consequent, next) && result(expression.alternate, next);
    if (expression.type !== "Identifier") return false;
    const variable = variableFor(expression, context);
    return !variable?.references.some((reference) => reference.isWrite() && !reference.init) &&
      variable?.defs[0]?.type === "Variable" && result(variable.defs[0].node.init, next);
  }
  function initializer(expression, seen = new Set()) {
    expression = unwrap(expression);
    if (!expression || seen.has(expression)) return false;
    const next = new Set([...seen, expression]);
    if (functions.has(expression.type)) {
      const values = returnedValues(expression.body);
      return values.length > 0 && values.every((value) => result(value));
    }
    if (ownFactory(expression)) return true;
    if (expression.type !== "Identifier") return false;
    const variable = variableFor(expression, context);
    if (variable?.references.some((reference) => reference.isWrite() && !reference.init)) return false;
    const definition = variable?.defs[0];
    if (definition?.type === "FunctionName") return initializer(definition.node, next);
    return definition?.type === "Variable" && initializer(definition.node.init, next);
  }
  return call.arguments.length === 1 && initializer(call.arguments[0]);
}

function rule(ruleId) {
  const descriptions = {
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
      const effectFor = (definitionId) => state.effectMetadata.effects.find((effect) => effect.definitionId === definitionId) ?? null;
      const effects = [
        ["state-011", effectFor("ui-local-state")],
        ["state-012", effectFor("ui-hook-local-state")],
        ["state-013", effectFor("ui-zustand-runtime-state")],
      ].filter(([, effect]) => effect);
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
            functionKind: kind,
            retainsOwnStore: runtimeRetention,
          };
          for (const [ruleId, effect] of effects) {
            const evaluation = evaluateUiPolicyEffect(effect, { ...place, facts });
            if (evaluation.permission === "forbidden") dispatch(ruleId, node);
          }
        },
      };
    }, (id, node) => {
      if (id === ruleId) context.report({ node, messageId: "violation" });
    });
  },
  };
}

export const localStateRules = Object.freeze(Object.fromEntries(["state-011", "state-012", "state-013"].map((id) => [id, rule(id)])));
