import { zustandContext } from "#src/features/analysis/infrastructure/eslint/rules/architecture/zustand-context.js";
import type { Rule } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";

const rule: Rule = {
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
        const selector = zustand.selectorArgument(node, kind);
        if (selector && zustand.subscription(node, { hasSelector: true, unstable: Boolean(zustand.literalOutput(selector)) }, kind).permission === "forbidden") {
          context.report({ node, messageId: "unstable" });
        }
      },
    };
  },
};

export default rule;
