import { withProjectionLimitation } from "#src/features/rules/domain/registry/architecture-metadata.js";
import { withConfigurationInputs } from "#src/features/rules/domain/registry/define-message.js";
import { missingExtension } from "#src/features/rules/domain/registry/relative-imports/missing-extension.js";
import { noRelativeInternalImports } from "#src/features/rules/domain/registry/relative-imports/no-relative-internal-imports.js";
import { sourceLintRule } from "#src/features/rules/domain/registry/source-lint.js";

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

export const relativeImportMessages: Record<string, ReturnType<typeof sourceLintRule>> = {
  importTypeSideEffects: sourceLintRule({
    code: "IMPORT-003", rule: "typescript/no-import-type-side-effects",
    summary: "Use a declaration-level type import for bindings used exclusively as inline types.",
    reason: "With verbatimModuleSyntax the empty import left in JavaScript still initializes the module.",
    fix: "Use import type for the declaration. If initialization is intentional, load it explicitly in composition.",
    limit: "Requires an owner TypeScript project with verbatimModuleSyntax enabled. Other value imports can still load the module.",
    input: "compilerOptions.verbatimModuleSyntax",
  }),
  ...Object.fromEntries(Object.entries(relativeMessages).map(([name, definition]) => [name,
  withProjectionLimitation(definition,
    "This checker uses configured source roots and aliases to classify internal imports. Those inputs affect lint scope and matching; the shared projection does not render import-edge constraints, so the rule remains explicitly unmapped.")])),
};
