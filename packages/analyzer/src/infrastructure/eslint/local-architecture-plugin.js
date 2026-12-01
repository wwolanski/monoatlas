import { engineRules } from "#src/infrastructure/eslint/rules/architecture/state-engine.js";
import { selectorRuntimeDependencies, selectorExternalEffects, selectorInputMutation } from "#src/infrastructure/eslint/rules/architecture/state-selectors.js";
import { accessRules } from "#src/infrastructure/eslint/rules/architecture/state-access.js";
import zustandSelected from "#src/infrastructure/eslint/rules/architecture/zustand-selected.js";
import zustandStableSelector from "#src/infrastructure/eslint/rules/architecture/zustand-stable-selector.js";
import zustandAtomicSelector from "#src/infrastructure/eslint/rules/architecture/zustand-atomic-selector.js";
import uiHookPlacement from "#src/infrastructure/eslint/rules/architecture/ui-hook-placement.js";
import { localStateRules } from "#src/infrastructure/eslint/rules/architecture/ui-local-state.js";
import uiModelPlacement from "#src/infrastructure/eslint/rules/architecture/ui-model-placement.js";
import { uiModelPurityRules } from "#src/infrastructure/eslint/rules/architecture/ui-model-purity.js";
import { coreBoundaryRules } from "#src/infrastructure/eslint/rules/architecture/core-boundaries.js";
import { explicitPortDependencyRules } from "#src/infrastructure/eslint/rules/architecture/explicit-port-dependencies.js";
import { portAdapterBoundaryRules } from "#src/infrastructure/eslint/rules/architecture/port-adapter-boundaries.js";
import noPassThroughPublicApi from "#src/infrastructure/eslint/rules/architecture/no-pass-through-public-api.js";
import noInternalReExports from "#src/infrastructure/eslint/rules/architecture/no-internal-reexports.js";
import {
  allowedPackageDependencies,
  noPrivatePackageImports,
  packageLayerBoundaryRules,
} from "#src/infrastructure/eslint/rules/architecture/package-boundaries.js";
import noSelfPublicEntrypointImport from "#src/infrastructure/eslint/rules/architecture/no-self-public-entrypoint-import.js";
import noPublicApiExportAlias from "#src/infrastructure/eslint/rules/architecture/no-public-api-export-alias.js";
import noPublicApiWildcardExport from "#src/infrastructure/eslint/rules/architecture/no-public-api-wildcard-export.js";
import { libraryBoundaryRules } from "#src/infrastructure/eslint/rules/architecture/library-boundaries.js";
import noTypesTypesFile from "#src/infrastructure/eslint/rules/types/no-types-types-file.js";
import publicEntrypointOnly from "#src/infrastructure/eslint/rules/architecture/public-entrypoint-only.js";
import typeFileRequiresExport from "#src/infrastructure/eslint/rules/types/type-file-requires-export.js";
import typeFilesOnly from "#src/infrastructure/eslint/rules/types/type-files-only.js";
import testModuleBoundary from "#src/infrastructure/eslint/rules/tests/test-module-boundary.js";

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
