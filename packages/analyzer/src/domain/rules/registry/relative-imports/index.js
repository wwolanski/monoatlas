import { missingExtension } from "#src/domain/rules/registry/relative-imports/missing-extension.js";
import { noRelativeInternalImports } from "#src/domain/rules/registry/relative-imports/no-relative-internal-imports.js";
import { withConfigurationInputs } from "#src/domain/rules/registry/define-message.js";

export const relativeImportMessages = {
  missingExtension: withConfigurationInputs(missingExtension, [
    {
      path: "paths.source",
      role: "scope",
      description: "Production source root checked by the rule.",
    },
    {
      path: "paths.packages",
      role: "scope",
      description: "Optional package scope checked by the rule.",
    },
  ]),
  noRelativeInternalImports: withConfigurationInputs(
    noRelativeInternalImports,
    [
      {
        path: "paths.source",
        role: "scope-and-default",
        description: "Default source scope transformed into module file globs.",
      },
      {
        path: "alias",
        role: "default-source",
        description: "Default canonical alias when canonicalAlias is omitted.",
      },
    ],
  ),
};
