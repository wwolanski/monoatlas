import { createMonoAtlasEslintPlugin } from "#src/features/analysis/composition/operations/eslint-plugin.js";
import noIndirectReexports from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-indirect-reexports.js";
import noInternalImportAliases from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-internal-import-aliases.js";
import noInternalNamespaceImports from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-internal-namespace-imports.js";
import noInternalReexports from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-internal-reexports.js";
import noPassThroughPublicApi from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-pass-through-public-api.js";
import noPublicApiExportAlias from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-public-api-export-alias.js";
import noPublicApiWildcardExport from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-public-api-wildcard-export.js";
import noRelativeInternalImports from "#src/features/analysis/infrastructure/eslint/rules/relative-imports/no-relative-internal-imports.js";
import relativeImportExtension from "#src/features/analysis/infrastructure/eslint/rules/relative-imports/relative-import-extension.js";
import noTypesTypesFile from "#src/features/analysis/infrastructure/eslint/rules/type-rules/no-types-types-file.js";
import typeFileRequiresExport from "#src/features/analysis/infrastructure/eslint/rules/type-rules/type-file-requires-export.js";
import typeFilesOnly from "#src/features/analysis/infrastructure/eslint/rules/type-rules/type-files-only.js";

export const eslintPlugin = createMonoAtlasEslintPlugin({
  "no-internal-reexports": noInternalReexports,
  "no-internal-namespace-imports": noInternalNamespaceImports,
  "no-internal-import-aliases": noInternalImportAliases,
  "no-indirect-reexports": noIndirectReexports,
  "no-pass-through-public-api": noPassThroughPublicApi,
  "no-public-api-export-alias": noPublicApiExportAlias,
  "no-public-api-wildcard-export": noPublicApiWildcardExport,
  "no-types-types-file": noTypesTypesFile,
  "relative-import-extension": relativeImportExtension,
  "no-relative-internal-imports": noRelativeInternalImports,
  "type-file-requires-export": typeFileRequiresExport,
  "type-files-only": typeFilesOnly,
});
