import { stateContext } from "#src/infrastructure/eslint/rules/architecture/state-context.js";
import { stateImports } from "#src/infrastructure/eslint/rules/architecture/state-imports.js";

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
    return stateImports(context, state).visitors((origins, node) => {
      if (origins.some((origin) => origin.package
        ? state.apis.some((api) => origin.package === api.package || origin.package.startsWith(`${api.package}/`))
        : state.nodeFor(origin.file)?.statePolicy)) context.report({ node, messageId: "runtime" });
    });
  },
};
