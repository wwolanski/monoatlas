import path from "node:path";
import { stateContext } from "#src/infrastructure/eslint/rules/architecture/state-context.js";

const hookName = (name) => typeof name === "string" && /^use[A-Z0-9]/.test(name);

function functionName(node) {
  if (node.id?.type === "Identifier") return node.id.name;
  if (node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression") {
    const parent = node.parent;
    if (parent?.type === "VariableDeclarator" && parent.id.type === "Identifier") return parent.id.name;
    if (parent?.type === "AssignmentExpression" && parent.left.type === "Identifier") return parent.left.name;
    if (parent?.type === "Property") return parent.key.name ?? parent.key.value;
  }
  return null;
}

function isFunction(node) {
  return node && ["ArrowFunctionExpression", "FunctionDeclaration", "FunctionExpression"].includes(node.type);
}

function exported(node) {
  let current = node;
  while (current && !["FunctionDeclaration", "VariableDeclarator", "ExportDefaultDeclaration"].includes(current.type)) current = current.parent;
  if (current?.type === "FunctionDeclaration") current = current.parent;
  else if (current?.type === "VariableDeclarator") current = current.parent?.parent;
  return current?.type === "ExportNamedDeclaration" || current?.type === "ExportDefaultDeclaration";
}

function hasHookCall(node, root = node) {
  if (!node || typeof node !== "object") return false;
  if (node !== root && isFunction(node)) return false;
  if (node.type === "CallExpression") {
    const callee = node.callee;
    const name = callee.type === "Identifier" ? callee.name
      : callee.type === "MemberExpression" ? callee.computed ? callee.property.value : callee.property.name
        : null;
    if (hookName(name)) return true;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === "parent") continue;
    if (Array.isArray(value)) {
      if (value.some((child) => child?.type && hasHookCall(child, root))) return true;
    } else if (value?.type && hasHookCall(value, root)) return true;
  }
  return false;
}

function declaredHook(node) {
  const name = functionName(node);
  if (hookName(name)) return true;
  if (typeof name === "string" && /^[A-Z]/.test(name)) return false;
  return exported(node) && hasHookCall(node.body ?? node, node);
}

export default {
  meta: {
    type: "problem",
    schema: [],
    docs: { description: "Place recognized feature UI hooks in the selected component or hooks boundary." },
    messages: {
      colocated: "This custom hook is outside the feature's UI components. Keep presentation hooks beside the component that owns them.",
      directory: "This custom hook is outside the feature's generic UI hooks directory. Move it into the selected feature UI hooks boundary; keep state bindings in their named state folders.",
    },
  },
  create(context) {
    const state = stateContext(context);
    if (!state) return {};
    const reference = state.reference;
    if (!reference) return {};
    const choice = reference.decisionRecord.find((entry) => entry.id === "ui-hooks" && entry.active)?.value;
    if (!choice || !["colocated", "directory"].includes(choice)) return {};

    const ui = reference.nodes.find((node) => node.nodeId === "feature.ui");
    const components = reference.nodes.find((node) => node.nodeId === "feature.ui-components");
    const hooks = reference.nodes.find((node) => node.nodeId === "feature.ui-hooks");
    const resolved = state.node;
    const exempt = ["binding", "runtime"].includes(resolved?.statePolicy?.responsibility);
    const filePath = path.relative(path.resolve(state.settings.root ?? state.cwd), state.filename).split(path.sep).join("/");
    if (exempt || !ui?.path || !filePath.startsWith(`${ui.path}/`)) return {};

    const allowed = choice === "colocated"
      ? Boolean(components && resolved?.path && (resolved.path === components.path || resolved.path.startsWith(`${components.path}/`)))
      : Boolean(hooks && resolved?.nodeId === hooks.nodeId && filePath.startsWith(`${hooks.path}/`));
    if (allowed) return {};
    const messageId = choice;
    return {
      FunctionDeclaration(node) { if (declaredHook(node)) context.report({ node, messageId }); },
      ExportDefaultDeclaration(node) {
        if (["ArrowFunctionExpression", "FunctionExpression"].includes(node.declaration?.type) && declaredHook(node.declaration)) {
          context.report({ node: node.declaration, messageId });
        }
      },
      VariableDeclarator(node) {
        if (["ArrowFunctionExpression", "FunctionExpression"].includes(node.init?.type) && declaredHook(node.init)) {
          context.report({ node: node.id, messageId });
        }
      },
      Property(node) {
        if (["ArrowFunctionExpression", "FunctionExpression"].includes(node.value?.type) && declaredHook(node.value)) {
          context.report({ node: node.key, messageId });
        }
      },
    };
  },
};
