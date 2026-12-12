import path from "node:path";

import { stateContext } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/state-context.js";
import { classifyUiModelFile, isPresentationModel } from "#src/features/architecture/domain/ui-model-contract.js";
import { evaluateUiPolicyEffect } from "#src/features/architecture/domain/ui-policy-contract.js";

export default {
  meta: {
    type: "problem", schema: [],
    docs: { description: "Keep presentation model roles in their selected boundaries." },
    messages: { placement: "{{reason}} Keep hooks and state access in their own UI boundaries; move the transformation according to its responsibility." },
  },
  create(context) {
    const state = stateContext(context);
    if (!state?.reference) return {};
    const filePath = path.relative(path.resolve(state.cwd, state.settings.root ?? "."), state.filename).split(path.sep).join("/");
    const ui = state.reference.nodes.find((node) => node.nodeId === "feature.ui");
    const node = classifyUiModelFile(state.node ?? ui, filePath, "file");
    if (!isPresentationModel(node)) return {};
    const effect = state.effectMetadata.effects.find(({ definitionId }) => definitionId === "ui-model-placement") ?? null;
    const evaluation = evaluateUiPolicyEffect(effect, {
      reference: state.reference, node, path: filePath,
    });
    return evaluation.permission === "forbidden" ? {
      Program(program) { context.report({ node: program, messageId: "placement", data: { reason: evaluation.reason } }); },
    } : {};
  },
};
