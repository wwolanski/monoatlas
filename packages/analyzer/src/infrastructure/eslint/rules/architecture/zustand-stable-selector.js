import { zustandContext } from "#src/infrastructure/eslint/rules/architecture/zustand-context.js";

export default {
  meta: {
    type: "problem", schema: [],
    docs: { description: "Avoid returning a fresh object or array from a Zustand selector without shallow stabilization." },
    messages: {
      unstable: "This Zustand selector creates a new object or array for each store update. Select a value directly or stabilize an intentional composite with Zustand useShallow.",
    },
  },
  create(context) {
    const zustand = zustandContext(context);
    if (!zustand) return {};
    return {
      CallExpression(node) {
        const kind = zustand.apiCallKind(node);
        if (!kind) return;
        const policy = zustand.targetPolicy(node, kind);
        if (policy?.engine !== "zustand" || !["selected", "atomic"].includes(policy.subscriptions)) return;
        const selector = zustand.selectorArgument(node, kind);
        if (zustand.literalOutput(selector)) context.report({ node, messageId: "unstable" });
      },
    };
  },
};
