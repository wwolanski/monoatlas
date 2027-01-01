import { publicFacadeRules } from "#src/features/analysis/infrastructure/eslint/public-facade-rules.js";
import { coreBoundaryRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/core-boundaries.js";
import { explicitPortDependencyRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/explicit-port-dependencies.js";
import { libraryBoundaryRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/library-boundaries.js";
import noIndirectReexports from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-indirect-reexports.js";
import noInternalImportAliases from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-internal-import-aliases.js";
import noInternalNamespaceImports from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-internal-namespace-imports.js";
import noInternalReExports from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-internal-reexports.js";
import {
  allowedPackageDependencies,
  noPrivatePackageImports,
  packageLayerBoundaryRules,
} from "#src/features/analysis/infrastructure/eslint/rules/architecture/package-boundaries.js";
import { portAdapterBoundaryRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/port-adapter-boundaries.js";
import { portableDomainBoundaryRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/portable-domain-boundaries.js";
import publicEntrypointOnly from "#src/features/analysis/infrastructure/eslint/rules/architecture/public-entrypoint-only.js";
import { stateDuplicateReadRule } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-duplicate-read.js";
import { stateMirrorRule } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-mirror.js";
import testModuleBoundary from "#src/features/analysis/infrastructure/eslint/rules/tests/test-module-boundary.js";
import noTypesTypesFile from "#src/features/analysis/infrastructure/eslint/rules/type-rules/no-types-types-file.js";
import typeFileRequiresExport from "#src/features/analysis/infrastructure/eslint/rules/type-rules/type-file-requires-export.js";
import typeFilesOnly from "#src/features/analysis/infrastructure/eslint/rules/type-rules/type-files-only.js";
import { uiPlacementArchitectureRules, uiStateArchitectureRules } from "#src/features/analysis/infrastructure/eslint/ui-state-architecture-rules.js";

export const localArchitectureRules = {
  rules: {
    "no-internal-reexports": noInternalReExports,
    "no-internal-namespace-imports": noInternalNamespaceImports,
    "no-internal-import-aliases": noInternalImportAliases,
    "no-indirect-reexports": noIndirectReexports,
    "no-private-package-imports": noPrivatePackageImports,
    "allowed-package-dependencies": allowedPackageDependencies,
    ...packageLayerBoundaryRules,
    ...publicFacadeRules,
    ...libraryBoundaryRules,
    ...uiStateArchitectureRules,
    ...coreBoundaryRules,
    ...portableDomainBoundaryRules,
    ...explicitPortDependencyRules,
    ...portAdapterBoundaryRules,
    ...uiPlacementArchitectureRules,
    "state-023": stateMirrorRule,
    "state-024": stateDuplicateReadRule,

    "public-entrypoint-only": publicEntrypointOnly,
    "test-module-boundary": testModuleBoundary,
    "no-types-types-file": noTypesTypesFile,
    "type-file-requires-export": typeFileRequiresExport,
    "type-files-only": typeFilesOnly,
  },
};
