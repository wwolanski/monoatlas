import { stateContext } from "#src/infrastructure/eslint/rules/architecture/state-context.js";
import { stateImports } from "#src/infrastructure/eslint/rules/architecture/state-imports.js";
import { evaluateUiPolicyEffect, resolveUiPolicyEffect } from "#src/domain/architecture/ui-policy-contract.js";

export default {
  meta: {
    type: "problem", schema: [],
    docs: { description: "Keep declared presentation models independent of React and state runtimes." },
    messages: {
      runtime: "This presentation model depends on a React or state runtime value. Accept presentation data as arguments and keep transformations here; put React hooks in their selected presentation boundary and shared state access in its binding. Type-only imports are allowed.",
    },
  },
  create(context) {
    const state = stateContext(context);
    if (state?.node?.uiRole !== "model") return {};
    const effect = resolveUiPolicyEffect(state.reference, "ui-model-purity");
    return stateImports(context, state).visitors((origins, node) => {
      const runtimeDependency = origins.some((origin) => origin.package
        ? state.apis.some((api) => origin.package === api.package || origin.package.startsWith(`${api.package}/`))
        : state.nodeFor(origin.file)?.statePolicy);
      const evaluation = evaluateUiPolicyEffect(effect, {
        reference: state.reference, node: state.node,
        facts: { runtimeDependency, dependencyKind: "value" },
      });
      if (evaluation.permission === "forbidden") context.report({ node, messageId: "runtime" });
    });
  },
};
