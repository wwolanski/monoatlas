import { withProjectionLimitation } from "#src/features/rules/domain/registry/architecture-metadata.js";
import { withConfigurationInputs } from "#src/features/rules/domain/registry/define-message.js";
import { missingExtension } from "#src/features/rules/domain/registry/relative-imports/missing-extension.js";
import { noRelativeInternalImports } from "#src/features/rules/domain/registry/relative-imports/no-relative-internal-imports.js";

const relativeMessages = {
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
    {
      path: "selected TypeScript program compilerOptions.allowImportingTsExtensions",
      role: "checker-fact",
      description: "Allows an explicit .ts, .tsx, .mts or .cts specifier when it resolves to that TypeScript source file.",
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

export const relativeImportMessages = Object.fromEntries(Object.entries(relativeMessages).map(([name, definition]) => [name,
  withProjectionLimitation(definition,
    "This checker uses configured source roots and aliases to classify internal imports. Those inputs affect lint scope and matching; the shared projection does not render import-edge constraints, so the rule remains explicitly unmapped.")]));
