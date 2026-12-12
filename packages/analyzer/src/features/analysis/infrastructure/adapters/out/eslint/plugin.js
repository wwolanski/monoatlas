import noInternalReexports from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/no-internal-reexports.js";
import noPassThroughPublicApi from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/no-pass-through-public-api.js";
import noPublicApiExportAlias from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/no-public-api-export-alias.js";
import noPublicApiWildcardExport from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/no-public-api-wildcard-export.js";
import noRelativeInternalImports from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/relative-imports/no-relative-internal-imports.js";
import relativeImportExtension from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/relative-imports/relative-import-extension.js";
import noTypesTypesFile from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/types/no-types-types-file.js";
import typeFileRequiresExport from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/types/type-file-requires-export.js";
import typeFilesOnly from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/types/type-files-only.js";

const eslintPlugin = {
  meta: {
    name: "monoatlas",
    version: "2.0.0",
  },
  configs: {},
  rules: {
    "no-internal-reexports": noInternalReexports,
    "no-pass-through-public-api": noPassThroughPublicApi,
    "no-public-api-export-alias": noPublicApiExportAlias,
    "no-public-api-wildcard-export": noPublicApiWildcardExport,
    "no-types-types-file": noTypesTypesFile,
    "relative-import-extension": relativeImportExtension,
    "no-relative-internal-imports": noRelativeInternalImports,
    "type-file-requires-export": typeFileRequiresExport,
    "type-files-only": typeFilesOnly,
  },
  processors: {},
};

Object.assign(eslintPlugin.configs, {
  "flat/recommended": [
    {
      plugins: { monoatlas: eslintPlugin },
      rules: {
        "monoatlas/no-internal-reexports": "error",
        "monoatlas/no-pass-through-public-api": "error",
        "monoatlas/no-public-api-export-alias": "error",
        "monoatlas/no-public-api-wildcard-export": "error",
        "monoatlas/no-types-types-file": "error",
        "monoatlas/relative-import-extension": "error",
        "monoatlas/type-file-requires-export": "error",
        "monoatlas/type-files-only": "error",
      },
    },
  ],
});

export { eslintPlugin };
