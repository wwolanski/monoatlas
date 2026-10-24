import path from "node:path";
import { stateContext, unwrap, variableFor } from "#src/infrastructure/eslint/rules/architecture/state-context.js";
import { stateImports } from "#src/infrastructure/eslint/rules/architecture/state-imports.js";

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

export default {
  meta: {
    type: "problem", schema: [],
    docs: { description: "Keep React local state in the selected component or presentation hook responsibility." },
    messages: {
      boundary: "This React local state call is outside its permitted {{allowed}}. Keep interaction state in its owning component{{hooks}}; consume shared state through the selected state binding. File placement alone does not turn a custom hook into a component.",
      runtime: "This Zustand runtime may use React useState only to retain a lazily created store from its own store boundary, without a React setter. Keep shared transitions in that store's actions and component interaction state in its owning component.",
    },
  },
  create(context) {
    const state = stateContext(context);
    if (!state?.reference) return {};
    const ui = state.reference.nodes.find((node) => node.nodeId === "feature.ui");
    const relative = path.relative(path.resolve(state.cwd, state.settings.root ?? "."), state.filename).split(path.sep).join("/");
    if (!ui || !relative.startsWith(`${ui.path}/`) || state.node?.uiRole === "model") return {};
    const choice = state.reference.decisionRecord.find((entry) => entry.id === "ui-local-state" && entry.active)?.value;
    if (!["components", "components-and-hooks"].includes(choice)) return {};
    const responsibility = state.policy?.responsibility;
    // Definitions, selectors and bindings already reject these APIs through ARCH-028/029.
    if (responsibility && responsibility !== "runtime") return {};
    const components = state.reference.nodes.find((node) => node.uiRole === "components");
    const hooks = state.reference.nodes.find((node) => node.uiRole === "hooks");
    const hookPlacement = state.reference.decisionRecord.find((entry) => entry.id === "ui-hooks" && entry.active)?.value;
    const inside = (node) => node && relative.startsWith(`${node.path}/`);
    const imports = stateImports(context, state);
    return {
      CallExpression(node) {
        const origins = imports.origins(node.callee);
        if (!reactApi(origins, ["useState", "useReducer"])) return;
        if (responsibility === "runtime") {
          if (state.policy.engine === "react") return;
          if (state.policy.engine === "zustand") {
            if (reactApi(origins, ["useState"]) && functionKind(enclosingFunction(node), imports) === "component" &&
                retainsOwnStore(node, context, state, imports)) return;
            context.report({ node, messageId: "runtime" });
            return;
          }
        }
        const kind = functionKind(enclosingFunction(node), imports);
        if (inside(components) && kind === "component") return;
        if (choice === "components-and-hooks" && kind === "hook" &&
            (hookPlacement === "colocated" ? inside(components) : inside(hooks))) return;
        context.report({ node, messageId: "boundary", data: {
          allowed: choice === "components" ? "UI component responsibility" : "UI component or presentation hook responsibility",
          hooks: choice === "components-and-hooks" ? " or a presentation hook in the selected hook boundary" : "",
        } });
      },
    };
  },
};
