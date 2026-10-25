import { isPresentationModel, modelDependencyForbidden } from "#src/domain/architecture/ui-model-contract.js";
import { presentationPurityVisitors } from "#src/infrastructure/eslint/rules/architecture/presentation-purity-visitors.js";
import { stateContext } from "#src/infrastructure/eslint/rules/architecture/state-context.js";
import { stateImports } from "#src/infrastructure/eslint/rules/architecture/state-imports.js";
import { evaluateUiPolicyEffect, resolveUiPolicyEffect } from "#src/domain/architecture/ui-policy-contract.js";

export default {
  meta: {
    type: "problem", schema: [],
    docs: { description: "Keep declared presentation models independent of React and state runtimes." },
    messages: {
      mutation: "This presentation transformation mutates its input. Return derived values from the supplied snapshot; keep state transitions in the owning actions.",
      effect: "This presentation transformation invokes a recognized external effect. Perform I/O in application operations and infrastructure adapters; pass the resulting data into the model, mapper or formatter.",
      runtime: "This presentation transformation depends on a runtime outside its responsibility (React, state, a UI consumer, application operation or mapper imported by a formatter). Accept presentation data as arguments and keep transformations here; put React hooks in their selected presentation boundary and shared state access in its binding. Type-only imports are allowed.",
    },
  },
  create(context) {
    const state = stateContext(context);
    if (!isPresentationModel(state?.node)) return {};
    const effect = resolveUiPolicyEffect(state.reference, "ui-model-purity");
    const imports = stateImports(context, state).visitors((origins, node) => {
      const runtimeDependency = origins.some((origin) => origin.package
        ? ["react", "react-dom"].some((name) => origin.package === name || origin.package.startsWith(`${name}/`)) || state.apis.some((api) => origin.package === api.package || origin.package.startsWith(`${api.package}/`))
        : modelDependencyForbidden(state.node, state.nodeFor(origin.file)));
      const evaluation = evaluateUiPolicyEffect(effect, {
        reference: state.reference, node: state.node,
        facts: { runtimeDependency, dependencyKind: "value" },
      });
      if (evaluation.permission === "forbidden") context.report({ node, messageId: "runtime" });
    });
    const purity = presentationPurityVisitors(context, (node, messageId) => {
      const facts = { [messageId === "mutation" ? "inputMutation" : "externalEffect"]: true };
      if (evaluateUiPolicyEffect(effect, { reference: state.reference, node: state.node, facts }).permission === "forbidden") {
        context.report({ node, messageId });
      }
    });
    function jsx(node) {
      // JSX uses the React runtime even when the compiler supplies its import.
      if (!["JSXElement", "JSXFragment"].includes(node.parent?.type)) context.report({ node, messageId: "runtime" });
    }
    return { ...imports, ...purity, JSXElement: jsx, JSXFragment: jsx,
      CallExpression(node) { imports.CallExpression(node); purity.CallExpression(node); } };
  },
};
