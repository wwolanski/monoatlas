import { propertyName, stateContext, unwrap, variableFor } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/state-context.js";
import { stateImports } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/state-imports.js";
import { evaluateStateSelector } from "#src/features/architecture/domain/state-policy-contract.js";
import { selectorRuntimeDependencies as runtimeDefinition, selectorExternalEffects as effectDefinition, selectorInputMutation as mutationDefinition } from "#src/features/rules/domain/registry/architecture/state-selectors.js";

const mutators = new Set(["push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill", "copyWithin", "set", "add", "delete", "clear"]);
const effectGlobals = new Set(["fetch", "XMLHttpRequest", "WebSocket", "setTimeout", "setInterval", "localStorage", "sessionStorage", "indexedDB"]);

function selectorRule(messageId, definition) {
  return {
    meta: {
      type: "problem", schema: [],
      docs: { description: definition.summary },
      messages: { [messageId]: definition.message },
    },
    create(context) {
      const state = stateContext(context);
      if (state?.policy?.responsibility !== "selector") return {};
      function report(node) {
        const fact = { runtime: "runtimeDependency", mutation: "inputMutation", effect: "externalEffect" }[messageId];
        if (evaluateStateSelector(state.node, { [fact]: true }).permission === "forbidden") context.report({ node, messageId });
      }
      function input(node, seen = new Set()) {
        node = unwrap(node);
        if (!node || seen.has(node)) return false;
        const next = new Set([...seen, node]);
        if (node.type === "MemberExpression") return input(node.object, next);
        if (node.type !== "Identifier") return false;
        const definition = variableFor(node, context)?.defs[0];
        if (definition?.type === "Parameter") return true;
        return definition?.type === "Variable" && input(definition.node.init, next);
      }
      function mutation(node, target) {
        if (target?.type === "MemberExpression" && input(target.object)) report(node);
      }
      if (messageId === "runtime") {
        const imports = stateImports(context, state);
        return imports.visitors((origins, node) => {
          if (origins.some((origin) => origin.package ? state.apis.some((api) => origin.package === api.package || origin.package.startsWith(`${api.package}/`))
            : ["store", "action", "workflow", "binding", "runtime"].includes(state.nodeFor(origin.file)?.statePolicy?.responsibility))) report(node);
        });
      }
      return {
        ...(messageId === "mutation" ? {
          AssignmentExpression: (node) => mutation(node, unwrap(node.left)),
          UpdateExpression: (node) => mutation(node, unwrap(node.argument)),
          UnaryExpression: (node) => { if (node.operator === "delete") mutation(node, unwrap(node.argument)); },
        } : {}),
        CallExpression(node) {
          const callee = unwrap(node.callee);
          if (messageId === "mutation" && callee.type === "MemberExpression" && mutators.has(propertyName(callee)) && input(callee.object)) report(node);
          if (messageId === "mutation" && callee.type === "MemberExpression" && callee.object.type === "Identifier" && callee.object.name === "Object" &&
            ["assign", "defineProperty", "defineProperties"].includes(propertyName(callee)) && !variableFor(callee.object, context)?.defs.length && input(node.arguments[0])) report(node);
          let root = callee;
          while (root.type === "MemberExpression") root = root.object;
          if (messageId === "effect" && root.type === "Identifier" && effectGlobals.has(root.name) && !variableFor(root, context)?.defs.length) report(node);
        },
      };
    },
  };
}

export const selectorRuntimeDependencies = selectorRule("runtime", runtimeDefinition);
export const selectorExternalEffects = selectorRule("effect", effectDefinition);
export const selectorInputMutation = selectorRule("mutation", mutationDefinition);
