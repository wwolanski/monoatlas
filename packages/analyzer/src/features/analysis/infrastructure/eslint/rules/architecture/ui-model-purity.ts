import { presentationPurityVisitors } from "#src/features/analysis/infrastructure/eslint/rules/architecture/presentation-purity-visitors.js";
import { stateContext } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.js";
import type { State } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.types.js";
import { stateImports } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-imports.js";
import type { ImportCheck } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-imports.types.js";
import type { Context, Listeners, Node, Rule } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import {
  evaluateUiPolicyEffect, formatterMapperDependencyForbidden, isPresentationModel,
  modelRuntimeDependencyForbidden,
} from "#src/features/architecture/index.js";

import type { TSESTree } from "@typescript-eslint/utils";

const messages = Object.freeze({
  mutation: "This presentation transformation mutates its input. Return a derived value without changing the caller's snapshot.",
  effect: "This presentation transformation performs a recognized external effect. Move I/O to an application operation or infrastructure adapter and pass the result in as data.",
  runtime: "This presentation transformation depends on React, state runtime, a UI consumer, or an application operation. Accept presentation data as input; use type-only imports for shared contracts.",
  formatterMapper: "A formatter cannot depend on a mapper. Pass the mapped value to the formatter, or move the composition into the mapper.",
});

type Facts = NonNullable<Parameters<typeof evaluateUiPolicyEffect>[1]>["facts"];
interface ModelRule {
  effectId: string;
  messageId: keyof typeof messages;
  describe: string;
  visit(this: void, input: { state: State; context: Context; reportIfForbidden: (node: Node, facts: Facts) => void }): Listeners;
}

function rule({ effectId, messageId, describe, visit }: ModelRule): Rule {
  return {
    meta: {
      type: "problem",
      schema: [],
      docs: { description: describe },
      messages: { [messageId]: messages[messageId] },
    },
    create(context) {
      const state = stateContext(context);
      if (!state || !isPresentationModel(state.node)) return {};
      const effect = state.effectMetadata.effects.find(({ definitionId }) => definitionId === effectId) ?? null;
      const reportIfForbidden = (node: Node, facts: Facts) => {
        if (evaluateUiPolicyEffect(effect, { reference: state.reference, node: state.node, facts }).permission === "forbidden") {
          context.report({ node, messageId });
        }
      };
      return visit({ state, reportIfForbidden, context });
    },
  };
}

export const uiModelInputMutation = rule({
  effectId: "ui-model-input-purity",
  messageId: "mutation",
  describe: "Presentation models, mappers and formatters must not mutate their inputs.",
  visit: ({ context, reportIfForbidden }) => {
    const visitors = presentationPurityVisitors(context, (node, kind) => {
      if (kind === "mutation") reportIfForbidden(node, { inputMutation: true });
    });
    return visitors;
  },
});

export const uiModelExternalEffects = rule({
  effectId: "ui-model-effect-purity",
  messageId: "effect",
  describe: "Presentation models, mappers and formatters must not perform recognized external effects.",
  visit: ({ context, reportIfForbidden }) => {
    const visitors = presentationPurityVisitors(context, (node, kind) => {
      if (kind === "effect") reportIfForbidden(node, { externalEffect: true });
    });
    return visitors;
  },
});

export const uiModelRuntimeBoundary = rule({
  effectId: "ui-model-runtime-boundary",
  messageId: "runtime",
  describe: "Presentation models, mappers and formatters must not depend on UI or application runtimes.",
  visit: ({ context, state, reportIfForbidden }) => {
    const imports = stateImportsFrom(context, state, (origins, node) => {
      const runtimeDependency = origins.some((origin) => origin.package
        ? ["react", "react-dom"].some((name) => origin.package === name || origin.package?.startsWith(`${name}/`)) ||
          state.apis.some((api) => origin.package === api.package || origin.package?.startsWith(`${api.package}/`))
        : state.node && modelRuntimeDependencyForbidden(state.node, origin.file ? state.nodeFor(origin.file) : null));
      if (runtimeDependency) reportIfForbidden(node, { runtimeDependency: true, dependencyKind: "value" });
    });
    function jsx(node: TSESTree.JSXElement | TSESTree.JSXFragment) {
      // JSX uses the React runtime even when the compiler supplies its import.
      if (!["JSXElement", "JSXFragment"].includes(node.parent?.type)) {
        reportIfForbidden(node, { runtimeDependency: true, dependencyKind: "value" });
      }
    }
    return { ...imports, JSXElement: jsx, JSXFragment: jsx };
  },
});

export const uiFormatterMapperBoundary = rule({
  effectId: "ui-formatter-mapper-boundary",
  messageId: "formatterMapper",
  describe: "Formatters must not depend on mappers.",
  visit: ({ context, state, reportIfForbidden }) => stateImportsFrom(context, state, (origins, node) => {
    const forbidden = origins.some((origin) =>
      state.node && formatterMapperDependencyForbidden(state.node, origin.file ? state.nodeFor(origin.file) : null));
    if (forbidden) reportIfForbidden(node, { formatterMapperDependency: true, dependencyKind: "value" });
  }),
});

function stateImportsFrom(context: Context, state: State, onImport: ImportCheck) {
  return stateImports(context, state).visitors(onImport);
}

export const uiModelPurityRules = Object.freeze({
  "ui-model-input-mutation": uiModelInputMutation,
  "ui-model-external-effects": uiModelExternalEffects,
  "ui-model-runtime-boundary": uiModelRuntimeBoundary,
  "ui-formatter-mapper-boundary": uiFormatterMapperBoundary,
});
