import noPassThroughPublicApi from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-pass-through-public-api.js";
import noPublicApiExportAlias from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-public-api-export-alias.js";
import noPublicApiWildcardExport from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-public-api-wildcard-export.js";
import noSelfPublicEntrypointImport from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-self-public-entrypoint-import.js";

export const publicFacadeRules = {
    "no-self-public-entrypoint-import": noSelfPublicEntrypointImport,
    "no-pass-through-public-api": noPassThroughPublicApi,
    "no-public-api-export-alias": noPublicApiExportAlias,
    "no-public-api-wildcard-export": noPublicApiWildcardExport,
};
