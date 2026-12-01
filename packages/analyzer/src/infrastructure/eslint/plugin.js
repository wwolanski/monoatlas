import noInternalReexports from "#src/infrastructure/eslint/rules/architecture/no-internal-reexports.js";
import noPassThroughPublicApi from "#src/infrastructure/eslint/rules/architecture/no-pass-through-public-api.js";
import noPublicApiExportAlias from "#src/infrastructure/eslint/rules/architecture/no-public-api-export-alias.js";
import noPublicApiWildcardExport from "#src/infrastructure/eslint/rules/architecture/no-public-api-wildcard-export.js";
import noRelativeInternalImports from "#src/infrastructure/eslint/rules/relative-imports/no-relative-internal-imports.js";
import relativeImportExtension from "#src/infrastructure/eslint/rules/relative-imports/relative-import-extension.js";
import noTypesTypesFile from "#src/infrastructure/eslint/rules/types/no-types-types-file.js";
import typeFileRequiresExport from "#src/infrastructure/eslint/rules/types/type-file-requires-export.js";
import typeFilesOnly from "#src/infrastructure/eslint/rules/types/type-files-only.js";

const eslintPlugin = {
  meta: {
    name: "repoatlas",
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
      plugins: { repoatlas: eslintPlugin },
      rules: {
        "repoatlas/no-internal-reexports": "error",
        "repoatlas/no-pass-through-public-api": "error",
        "repoatlas/no-public-api-export-alias": "error",
        "repoatlas/no-public-api-wildcard-export": "error",
        "repoatlas/no-types-types-file": "error",
        "repoatlas/relative-import-extension": "error",
        "repoatlas/type-file-requires-export": "error",
        "repoatlas/type-files-only": "error",
      },
    },
  ],
});

export { eslintPlugin };
