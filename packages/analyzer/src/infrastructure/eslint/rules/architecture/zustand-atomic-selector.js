import granularSelectors from "eslint-plugin-granular-selectors";
import { isGranularPluginReport, zustandContext } from "#src/infrastructure/eslint/rules/architecture/zustand-context.js";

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
    const hasAtomicPolicy = zustand.state.policy?.engine === "zustand" && zustand.state.policy.subscriptions === "atomic" ||
      zustand.state.reference?.nodes.some((node) => node.statePolicy?.engine === "zustand" && node.statePolicy.subscriptions === "atomic");
    if (!hasAtomicPolicy) return {};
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
        const policy = kind && zustand.targetPolicy(call, kind);
        const selector = kind && zustand.selectorArgument(call, kind);
        if (policy?.engine === "zustand" && policy.subscriptions === "atomic" && selector) {
          reported.add(node);
          context.report({ node, message: "Select each consumed field from Zustand state individually under the atomic subscription policy." });
        }
      },
    };
  },
};
