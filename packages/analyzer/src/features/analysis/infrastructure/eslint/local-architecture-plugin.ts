import { coreBoundaryRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/core-boundaries.js";
import { explicitPortDependencyRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/explicit-port-dependencies.js";
import { libraryBoundaryRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/library-boundaries.js";
import noIndirectReexports from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-indirect-reexports.js";
import noInternalImportAliases from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-internal-import-aliases.js";
import noInternalNamespaceImports from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-internal-namespace-imports.js";
import noInternalReExports from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-internal-reexports.js";
import noPassThroughPublicApi from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-pass-through-public-api.js";
import noPublicApiExportAlias from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-public-api-export-alias.js";
import noPublicApiWildcardExport from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-public-api-wildcard-export.js";
import noSelfPublicEntrypointImport from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-self-public-entrypoint-import.js";
import {
  allowedPackageDependencies,
  noPrivatePackageImports,
  packageLayerBoundaryRules,
} from "#src/features/analysis/infrastructure/eslint/rules/architecture/package-boundaries.js";
import { portAdapterBoundaryRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/port-adapter-boundaries.js";
import { portableDomainBoundaryRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/portable-domain-boundaries.js";
import publicEntrypointOnly from "#src/features/analysis/infrastructure/eslint/rules/architecture/public-entrypoint-only.js";
import { accessRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-access.js";
import { stateDuplicateReadRule } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-duplicate-read.js";
import { engineRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-engine.js";
import { stateMirrorRule } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-mirror.js";
import { selectorRuntimeDependenciesRule, selectorExternalEffectsRule, selectorInputMutationRule } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-selectors.js";
import uiHookPlacement from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-hook-placement.js";
import { localStateRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-local-state.js";
import uiModelPlacement from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-model-placement.js";
import { uiModelPurityRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-model-purity.js";
import { uiTransformPlacementRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-transform-placement.js";
import zustandAtomicSelector from "#src/features/analysis/infrastructure/eslint/rules/architecture/zustand-atomic-selector.js";
import zustandSelected from "#src/features/analysis/infrastructure/eslint/rules/architecture/zustand-selected.js";
import zustandStableSelector from "#src/features/analysis/infrastructure/eslint/rules/architecture/zustand-stable-selector.js";
import testModuleBoundary from "#src/features/analysis/infrastructure/eslint/rules/tests/test-module-boundary.js";
import noTypesTypesFile from "#src/features/analysis/infrastructure/eslint/rules/type-rules/no-types-types-file.js";
import typeFileRequiresExport from "#src/features/analysis/infrastructure/eslint/rules/type-rules/type-file-requires-export.js";
import typeFilesOnly from "#src/features/analysis/infrastructure/eslint/rules/type-rules/type-files-only.js";

export const localArchitectureRules = {
  rules: {
    "no-internal-reexports": noInternalReExports,
    "no-internal-namespace-imports": noInternalNamespaceImports,
    "no-internal-import-aliases": noInternalImportAliases,
    "no-indirect-reexports": noIndirectReexports,
    "no-private-package-imports": noPrivatePackageImports,
    "allowed-package-dependencies": allowedPackageDependencies,
    ...packageLayerBoundaryRules,
    "no-self-public-entrypoint-import": noSelfPublicEntrypointImport,
    "no-pass-through-public-api": noPassThroughPublicApi,
    "no-public-api-export-alias": noPublicApiExportAlias,
    "no-public-api-wildcard-export": noPublicApiWildcardExport,
    ...libraryBoundaryRules,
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
    ...coreBoundaryRules,
    ...portableDomainBoundaryRules,
    ...explicitPortDependencyRules,
    ...portAdapterBoundaryRules,
    "ui-model-placement": uiModelPlacement,
    ...uiTransformPlacementRules,
    "state-023": stateMirrorRule,
    "state-024": stateDuplicateReadRule,

    "public-entrypoint-only": publicEntrypointOnly,
    "test-module-boundary": testModuleBoundary,
    "no-types-types-file": noTypesTypesFile,
    "type-file-requires-export": typeFileRequiresExport,
    "type-files-only": typeFilesOnly,
  },
};
