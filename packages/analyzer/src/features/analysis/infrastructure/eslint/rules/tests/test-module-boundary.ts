import { moduleDependencyVisitors } from "#src/features/analysis/infrastructure/eslint/module-dependency-visitors.js";
import { ruleSettings } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.js";
import type { EntryOptions, Node, Rule } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import { DEFAULT_PUBLIC_ENTRYPOINTS } from "#src/features/architecture/index.js";
import { classifyTestFile } from "#src/features/repository/observations.js";
import {
  featureForFile, featuresRootForSettings, isFeatureEntrypoint, resolveEslintModule,
  staticModuleSpecifier,
} from "#src/features/repository/typescript.js";
import { testsMessages } from "#src/features/rules/index.js";

import type { TSESLint } from "@typescript-eslint/utils";

const crossModuleMessage = testsMessages.crossModulePrivateImport.message;

function entrypointOptions(context: TSESLint.RuleContext<string, EntryOptions>) {
  return context.options[0]?.entrypoints ?? DEFAULT_PUBLIC_ENTRYPOINTS;
}

const rule: Rule<"crossModulePrivateImport", EntryOptions> = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Limit a module-owned test's private imports to its owning module.",
    },
    schema: [
      {
        type: "object",
        properties: {
          entrypoints: {
            type: "array",
            minItems: 1,
            uniqueItems: true,
            items: { type: "string", minLength: 1 },
          },
        },
        additionalProperties: false,
      },
    ],
    messages: { crossModulePrivateImport: crossModuleMessage },
  },

  create(context) {
    const settings = ruleSettings(context);
    const cwd = context.cwd ?? process.cwd();
    const filename = context.physicalFilename ?? context.filename;
    if (!featuresRootForSettings(settings, cwd)) return {};

    const classification = classifyTestFile(filename, settings, cwd);
    if (classification?.kind !== "module") return {};
    const sourceFeature = classification.feature;
    const entrypoints = entrypointOptions(context);

    const check = (source: Node) => {
      const specifier = staticModuleSpecifier(source);
      if (specifier === null) return;
      const target = resolveEslintModule(context, specifier);
      if (!target) return;

      const targetFeature = featureForFile(target, settings, cwd);
      if (
        !targetFeature ||
        targetFeature.root === sourceFeature.root ||
        isFeatureEntrypoint(target, targetFeature, entrypoints)
      ) {
        return;
      }
      context.report({ node: source, messageId: "crossModulePrivateImport" });
    };

    return moduleDependencyVisitors(check, context);
  },
};

export default rule;
