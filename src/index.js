import noInternalReexports from "#src/eslint-rules/no-internal-reexports.js";
import noPassThroughPublicApi from "#src/eslint-rules/no-pass-through-public-api.js";
import noPublicApiExportAlias from "#src/eslint-rules/no-public-api-export-alias.js";
import noPublicApiWildcardExport from "#src/eslint-rules/no-public-api-wildcard-export.js";
import noTypesTypesFile from "#src/eslint-rules/no-types-types-file.js";
import relativeImportExtension from "#src/eslint-rules/relative-import-extension.js";
import noRelativeInternalImports from "#src/eslint-rules/no-relative-internal-imports.js";
import typeFileRequiresExport from "#src/eslint-rules/type-file-requires-export.js";
import typeFilesOnly from "#src/eslint-rules/type-files-only.js";

import { lintMessageRegistry } from "#src/registry/index.js";

const plugin = {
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

Object.assign(plugin.configs, {
  "flat/recommended": [
    {
      plugins: { repoatlas: plugin },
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

const repoatlas = Object.freeze({
  name: "repoatlas",
  version: "2.0.0",
  eslintPlugin: plugin,
  registry: lintMessageRegistry,
});

export { lintMessageRegistry, plugin as eslintPlugin };
export {
  checkerCertainties,
  createDiagnostic,
  diagnosticSeverities,
  diagnosticsSummary,
  formatDiagnostic,
} from "#src/core/index.js";
export { defineRepoExtension } from "#src/extension/index.js";
export {
  checkFileLines,
  checkSourceDirectory,
  normalizeKnipReport,
  resolveTypeScriptBin,
  runKnip,
  runTypecheck,
} from "#src/providers/index.js";
export default repoatlas;
