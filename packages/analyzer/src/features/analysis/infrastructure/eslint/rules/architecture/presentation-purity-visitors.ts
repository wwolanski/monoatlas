import { AST_NODE_TYPES, TSESLint } from "@typescript-eslint/utils";

import { createBrowserEffectOrigin } from "#src/features/analysis/infrastructure/eslint/rules/architecture/browser-effect-origin.js";
import type { BrowserOrigin } from "#src/features/analysis/infrastructure/eslint/rules/architecture/browser-effect-origin.types.js";
import { propertyName, unwrap, variableFor } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.js";
import type { Input } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.types.js";
import type { Context, Listeners, Node } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";

const inputMutators = new Set(["push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill", "copyWithin", "set", "add", "delete", "clear"]);
const storageNames = new Set(["localStorage", "sessionStorage", "indexedDB"]);
const callableEffects = new Set(["fetch", "XMLHttpRequest", "WebSocket", "setTimeout", "setInterval"]);

/**
 * Build a static visitor set for presentation purity checks. This deliberately
 * follows only local variable initializers, destructuring and static property
 * access; it does not attempt to prove purity across helper calls or files.
 */
export function presentationPurityVisitors(context: Context, report: (node: Node, kind: "mutation" | "effect") => void): Listeners {
  const { effectOrigin, bindingPath, reassigned } = createBrowserEffectOrigin(context);

  function inputOrigin(node: Input, seen = new Set<Node>()): boolean {
    node = unwrap(node);
    if (!node || seen.has(node)) return false;
    const next = new Set([...seen, node]);
    if (node.type === AST_NODE_TYPES.MemberExpression) return inputOrigin(node.object, next);
    if (node.type !== AST_NODE_TYPES.Identifier) return false;

    const variable = variableFor(node, context);
    const definition = variable?.defs[0];
    if (definition?.type === TSESLint.Scope.DefinitionType.Parameter) {
      const parameter = definition.node.params?.find((candidate) => {
        const pattern = candidate?.type === AST_NODE_TYPES.AssignmentPattern ? candidate.left : candidate;
        return bindingPath(pattern, node.name) !== null;
      });
      return Boolean(parameter) && !reassigned(variable);
    }
    if (definition?.type !== TSESLint.Scope.DefinitionType.Variable || reassigned(variable) || !definition.node.init) return false;

    const path = bindingPath(definition.node.id, node.name);
    if (path === null) return false;
    return inputOrigin(definition.node.init, next);
  }

  function isStorage(origin: BrowserOrigin | null) {
    if (!origin) return false;
    if (origin.root.startsWith("direct:") && storageNames.has(origin.root.slice(7))) return true;
    return ["globalThis", "window", "self"].includes(origin.root) && storageNames.has(origin.path[0]);
  }

  function isBrowserEffect(origin: BrowserOrigin | null) {
    if (!origin) return false;
    if (origin.root.startsWith("direct:")) {
      const name = origin.root.slice(7);
      return callableEffects.has(name) && origin.path.length === 0 || storageNames.has(name);
    }
    if (["globalThis", "window", "self"].includes(origin.root)) {
      return callableEffects.has(origin.path[0]) && origin.path.length === 1 || storageNames.has(origin.path[0]);
    }
    return false;
  }

  function objectMutation(origin: BrowserOrigin | null) {
    if (!origin) return false;
    const method = origin?.root === "Object" && origin.path.length === 1 ? origin.path[0]
      : ["globalThis", "window", "self"].includes(origin?.root) && origin.path.length === 2 && origin.path[0] === "Object" ? origin.path[1] : null;
    return ["assign", "defineProperty", "defineProperties"].includes(method ?? "");
  }

  function mutation(node: Node, target: Node) {
    target = unwrap(target);
    if (target?.type === AST_NODE_TYPES.MemberExpression && inputOrigin(target.object)) report(node, "mutation");
  }

  return {
    AssignmentExpression(node) {
      mutation(node, node.left);
      if (isStorage(effectOrigin(node.left))) report(node, "effect");
    },
    UpdateExpression(node) { mutation(node, node.argument); },
    UnaryExpression(node) {
      if (node.operator === "delete") {
        mutation(node, node.argument);
        if (isStorage(effectOrigin(node.argument))) report(node, "effect");
      }
    },
    CallExpression(node) {
      const callee = unwrap(node.callee);
      const origin = effectOrigin(callee);
      if (callee?.type === AST_NODE_TYPES.MemberExpression && inputMutators.has(propertyName(callee) ?? "") && inputOrigin(callee.object)) report(node, "mutation");
      if (objectMutation(origin) && inputOrigin(node.arguments[0])) report(node, "mutation");
      if (isBrowserEffect(origin)) report(node, "effect");
      else if (isStorage(origin)) report(node, "effect");
    },
    NewExpression(node) {
      if (isBrowserEffect(effectOrigin(node.callee))) report(node, "effect");
    },
    MemberExpression(node) {
      if (!isStorage(effectOrigin(node.object))) return;
      if (node.parent?.type === AST_NODE_TYPES.AssignmentExpression && node.parent.left === node) return;
      if (node.parent?.type === AST_NODE_TYPES.UnaryExpression && node.parent.operator === "delete") return;
      if ((node.parent?.type === AST_NODE_TYPES.CallExpression || String(node.parent?.type) === "OptionalCallExpression") && "callee" in node.parent && node.parent.callee === node) return;
      report(node, "effect");
    },
  };
}
