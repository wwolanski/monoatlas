import { createRequire } from "node:module";

import { AST_NODE_TYPES } from "@typescript-eslint/utils";

import { isGranularPluginReport, zustandContext } from "#src/features/analysis/infrastructure/eslint/rules/architecture/zustand-context.js";
import type { Context, Listeners, Node } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";

type AtomicContext = Context & { report(descriptor: { node: Node; message: string }): void };
interface GranularRule {
  meta: object;
  create(context: AtomicContext): Listeners;
}

function isGranularRule(value: unknown): value is GranularRule {
  return !!value && typeof value === "object" && "meta" in value && typeof value.meta === "object" &&
    "create" in value && typeof value.create === "function";
}

function loadGranularRule(): GranularRule {
  const plugin: unknown = createRequire(import.meta.url)("eslint-plugin-granular-selectors");
  if (plugin && typeof plugin === "object" && "rules" in plugin && plugin.rules && typeof plugin.rules === "object" &&
      "granular-selectors" in plugin.rules && isGranularRule(plugin.rules["granular-selectors"])) {
    return plugin.rules["granular-selectors"];
  }
  throw new TypeError("Expected the granular-selectors ESLint rule.");
}

const granularRule = loadGranularRule();

const rule = {
  meta: {
    ...granularRule.meta,
    fixable: undefined,
    schema: [],
    docs: { description: "Require atomic property reads for Zustand subscriptions selected by the architecture policy." },
  },
  create(context: AtomicContext): Listeners {
    const zustand = zustandContext(context);
    if (!zustand) return {};
    const reported = new WeakSet();
    const guardedContext = Object.create(context) as AtomicContext;
    Object.defineProperties(guardedContext, {
      options: { value: [{ include: [".*"] }] },
      report: { value: (descriptor: { node?: Node }) => {
        const node = descriptor?.node;
        if (!node || !isGranularPluginReport(node, context, zustand)) return;
        reported.add(node);
        context.report({
          node,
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
        if (reported.has(node) || node.id?.type !== AST_NODE_TYPES.ObjectPattern) return;
        const call = node.init?.type === AST_NODE_TYPES.CallExpression ? node.init : null;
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

export default rule;
