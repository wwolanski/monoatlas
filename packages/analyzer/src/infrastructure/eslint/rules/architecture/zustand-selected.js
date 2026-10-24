import { zustandContext } from "#src/infrastructure/eslint/rules/architecture/zustand-context.js";

export default {
  meta: {
    type: "problem", schema: [],
    docs: { description: "Require an explicit non-identity selector for Zustand subscriptions." },
    messages: {
      missing: "This Zustand subscription reads the complete store. Pass a selector for the values this consumer needs.",
      identity: "This Zustand selector returns the complete store. Return the specific state value this consumer needs.",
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
        if (!selector) {
          context.report({ node, messageId: "missing" });
        } else if (zustand.isIdentity(selector)) {
          context.report({ node, messageId: "identity" });
        }
      },
    };
  },
};
