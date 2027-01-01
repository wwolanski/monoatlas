import { accessRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-access.js";
import { engineRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-engine.js";
import { selectorRuntimeDependenciesRule, selectorExternalEffectsRule, selectorInputMutationRule } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-selectors.js";
import uiHookPlacement from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-hook-placement.js";
import { localStateRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-local-state.js";
import uiModelPlacement from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-model-placement.js";
import { uiModelPurityRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-model-purity.js";
import { uiTransformPlacementRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-transform-placement.js";
import zustandAtomicSelector from "#src/features/analysis/infrastructure/eslint/rules/architecture/zustand-atomic-selector.js";
import zustandSelected from "#src/features/analysis/infrastructure/eslint/rules/architecture/zustand-selected.js";
import zustandStableSelector from "#src/features/analysis/infrastructure/eslint/rules/architecture/zustand-stable-selector.js";

export const uiStateArchitectureRules = {
    ...engineRules,
    "selector-runtime-dependencies": selectorRuntimeDependenciesRule,
    "selector-external-effects": selectorExternalEffectsRule,
    "selector-input-mutation": selectorInputMutationRule,
    ...accessRules,
    "zustand-selected": zustandSelected,
    "zustand-stable-selector": zustandStableSelector,
    "zustand-atomic-selector": zustandAtomicSelector,
    "ui-hook-placement": uiHookPlacement,
    ...localStateRules,
    ...uiModelPurityRules,
};

export const uiPlacementArchitectureRules = {
  "ui-model-placement": uiModelPlacement,
  ...uiTransformPlacementRules,
};
