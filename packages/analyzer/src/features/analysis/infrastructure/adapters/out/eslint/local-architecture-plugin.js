import { coreBoundaryRules } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/core-boundaries.js";
import { explicitPortDependencyRules } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/explicit-port-dependencies.js";
import { libraryBoundaryRules } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/library-boundaries.js";
import noInternalReExports from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/no-internal-reexports.js";
import noPassThroughPublicApi from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/no-pass-through-public-api.js";
import noPublicApiExportAlias from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/no-public-api-export-alias.js";
import noPublicApiWildcardExport from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/no-public-api-wildcard-export.js";
import noSelfPublicEntrypointImport from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/no-self-public-entrypoint-import.js";
import {
  allowedPackageDependencies,
  noPrivatePackageImports,
  packageLayerBoundaryRules,
} from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/package-boundaries.js";
import { portAdapterBoundaryRules } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/port-adapter-boundaries.js";
import publicEntrypointOnly from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/public-entrypoint-only.js";
import { accessRules } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/state-access.js";
import { engineRules } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/state-engine.js";
import { selectorRuntimeDependencies, selectorExternalEffects, selectorInputMutation } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/state-selectors.js";
import uiHookPlacement from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/ui-hook-placement.js";
import { localStateRules } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/ui-local-state.js";
import uiModelPlacement from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/ui-model-placement.js";
import { uiModelPurityRules } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/ui-model-purity.js";
import zustandAtomicSelector from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/zustand-atomic-selector.js";
import zustandSelected from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/zustand-selected.js";
import zustandStableSelector from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/zustand-stable-selector.js";
import testModuleBoundary from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/tests/test-module-boundary.js";
import noTypesTypesFile from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/types/no-types-types-file.js";
import typeFileRequiresExport from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/types/type-file-requires-export.js";
import typeFilesOnly from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/types/type-files-only.js";

export const localArchitectureRules = {
  rules: {
    "no-internal-reexports": noInternalReExports,
    "no-private-package-imports": noPrivatePackageImports,
    "allowed-package-dependencies": allowedPackageDependencies,
    ...packageLayerBoundaryRules,
    "no-self-public-entrypoint-import": noSelfPublicEntrypointImport,
    "no-pass-through-public-api": noPassThroughPublicApi,
    "no-public-api-export-alias": noPublicApiExportAlias,
    "no-public-api-wildcard-export": noPublicApiWildcardExport,
    ...libraryBoundaryRules,
    ...engineRules,
    "selector-runtime-dependencies": selectorRuntimeDependencies,
    "selector-external-effects": selectorExternalEffects,
    "selector-input-mutation": selectorInputMutation,
    ...accessRules,
    "zustand-selected": zustandSelected,
    "zustand-stable-selector": zustandStableSelector,
    "zustand-atomic-selector": zustandAtomicSelector,
    "ui-hook-placement": uiHookPlacement,
    ...localStateRules,
    ...uiModelPurityRules,
    ...coreBoundaryRules,
    ...explicitPortDependencyRules,
    ...portAdapterBoundaryRules,
    "ui-model-placement": uiModelPlacement,

    "public-entrypoint-only": publicEntrypointOnly,
    "test-module-boundary": testModuleBoundary,
    "no-types-types-file": noTypesTypesFile,
    "type-file-requires-export": typeFileRequiresExport,
    "type-files-only": typeFilesOnly,
  },
};
