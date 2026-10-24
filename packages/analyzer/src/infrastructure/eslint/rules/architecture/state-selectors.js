import { evaluateStateSelector } from "#src/domain/architecture/state-policy-contract.js";
import { propertyName, stateContext, unwrap, variableFor } from "#src/infrastructure/eslint/rules/architecture/state-context.js";
import { stateImports } from "#src/infrastructure/eslint/rules/architecture/state-imports.js";

const mutators = new Set(["push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill", "copyWithin", "set", "add", "delete", "clear"]);
const effectGlobals = new Set(["fetch", "XMLHttpRequest", "WebSocket", "setTimeout", "setInterval", "localStorage", "sessionStorage", "indexedDB"]);

export default {
  meta: {
    type: "problem", schema: [],
    docs: { description: "Keep separated selectors as snapshot projections with no recognized state runtime imports or input mutations." },
    messages: {
      runtime: "This selector imports a state runtime, store value, action or UI binding. Accept a snapshot as an argument and import only its types; subscribe and invoke actions in the selected UI binding or component.",
      mutation: "This selector directly mutates its input. Return a derived value without changing the snapshot; put state transitions in named actions of the owning store or its selected actions directory.",
      effect: "This selector invokes a recognized external effect. Keep selectors as snapshot projections and perform effects through application operations and infrastructure adapters.",
    },
  },
  create(context) {
    const state = stateContext(context);
    if (state?.policy?.responsibility !== "selector") return {};
    const imports = stateImports(context, state);
    function report(node, messageId) {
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
      if (target?.type === "MemberExpression" && input(target.object)) report(node, "mutation");
    }
    const visitors = imports.visitors((origins, node) => {
      if (origins.some((origin) => origin.package ? state.apis.some((api) => origin.package === api.package || origin.package.startsWith(`${api.package}/`))
        : ["store", "action", "workflow", "binding", "runtime"].includes(state.nodeFor(origin.file)?.statePolicy?.responsibility))) report(node, "runtime");
    });
    return {
      ...visitors,
      AssignmentExpression: (node) => mutation(node, unwrap(node.left)),
      UpdateExpression: (node) => mutation(node, unwrap(node.argument)),
      UnaryExpression: (node) => { if (node.operator === "delete") mutation(node, unwrap(node.argument)); },
      CallExpression(node) {
        visitors.CallExpression(node);
        const callee = unwrap(node.callee);
        if (callee.type === "MemberExpression" && mutators.has(propertyName(callee)) && input(callee.object)) report(node, "mutation");
        if (callee.type === "MemberExpression" && callee.object.type === "Identifier" && callee.object.name === "Object" &&
          ["assign", "defineProperty", "defineProperties"].includes(propertyName(callee)) && !variableFor(callee.object, context)?.defs.length && input(node.arguments[0])) report(node, "mutation");
        let root = callee;
        while (root.type === "MemberExpression") root = root.object;
        if (root.type === "Identifier" && effectGlobals.has(root.name) && !variableFor(root, context)?.defs.length) report(node, "effect");
      },
    };
  },
};
