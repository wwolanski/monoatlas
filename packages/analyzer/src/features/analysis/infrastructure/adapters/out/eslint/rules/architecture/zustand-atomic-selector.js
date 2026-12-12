import granularSelectors from "eslint-plugin-granular-selectors";

import { isGranularPluginReport, zustandContext } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/zustand-context.js";

const granularRule = granularSelectors.rules["granular-selectors"];

export default {
  meta: {
    ...granularRule.meta,
    fixable: undefined,
    schema: [],
    docs: { description: "Require atomic property reads for Zustand subscriptions selected by the architecture policy." },
  },
  create(context) {
    const zustand = zustandContext(context);
    if (!zustand) return {};
    const reported = new WeakSet();
    const guardedContext = Object.create(context);
    Object.defineProperties(guardedContext, {
      options: { value: [{ include: [".*"] }] },
      report: { value: (descriptor, ...legacy) => {
        const report = typeof descriptor === "object" && descriptor !== null ? descriptor : { node: descriptor, message: legacy[0] };
        if (!isGranularPluginReport(report.node, context, zustand)) return;
        reported.add(report.node);
        context.report({
          node: report.node,
          message: "This destructuring reads several fields from one Zustand selection. Select each consumed field individually under the atomic subscription policy.",
        });
      } },
    });
    const listeners = granularRule.create(guardedContext);
    const upstreamVariableDeclarator = listeners.VariableDeclarator;
    return {
      ...listeners,
      VariableDeclarator(node) {
        upstreamVariableDeclarator?.(node);
        if (reported.has(node) || node.id?.type !== "ObjectPattern") return;
        const call = node.init?.type === "CallExpression" ? node.init : null;
        if (!call) return;
        const kind = zustand.apiCallKind(call);
        const selector = kind && zustand.selectorArgument(call, kind);
        if (selector && zustand.subscription(call, { hasSelector: true, destructured: true }, kind).permission === "forbidden") {
          reported.add(node);
          context.report({ node, message: "Select each consumed field from Zustand state individually under the atomic subscription policy." });
        }
      },
    };
  },
};
