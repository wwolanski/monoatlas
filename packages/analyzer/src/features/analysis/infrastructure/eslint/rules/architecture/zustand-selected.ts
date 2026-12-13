import { zustandContext } from "#src/features/analysis/infrastructure/eslint/rules/architecture/zustand-context.js";
import type { Rule } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";

const rule: Rule = {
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
        const selector = zustand.selectorArgument(node, kind);
        if (zustand.subscription(node, { hasSelector: Boolean(selector), identity: zustand.isIdentity(selector) }, kind).permission !== "forbidden") return;
        if (!selector) {
          context.report({ node, messageId: "missing" });
        } else if (zustand.isIdentity(selector)) {
          context.report({ node, messageId: "identity" });
        }
      },
    };
  },
};

export default rule;
