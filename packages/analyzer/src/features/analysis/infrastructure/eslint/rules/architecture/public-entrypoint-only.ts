import { evaluateResolvedFeatureImportPolicy } from "#src/features/analysis/infrastructure/eslint/feature-import-policy.js";
import { moduleDependencyVisitors } from "#src/features/analysis/infrastructure/eslint/module-dependency-visitors.js";
import { ruleSettings } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.js";
import type { EntryOptions, Node, Rule } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import { DEFAULT_PUBLIC_ENTRYPOINTS } from "#src/features/architecture/index.js";
import { classifyTestFile } from "#src/features/repository/observations.js";
import {
  featureForFile, featuresRootForSettings, firstExistingFeatureEntrypoint, isFeatureEntrypoint,
  publicEntrypointsForSettings, resolveEslintModule, staticModuleSpecifier,
} from "#src/features/repository/typescript.js";
import { architectureMessages } from "#src/features/rules/index.js";

import type { TSESLint } from "@typescript-eslint/utils";

const crossModuleMessage = architectureMessages.crossModuleDeepImport.message;

function entrypointOptions(context: TSESLint.RuleContext<string, EntryOptions>) {
  const configured =
    ruleSettings(context).publicEntrypoints ??
    context.options[0]?.entrypoints ??
    DEFAULT_PUBLIC_ENTRYPOINTS;
  return publicEntrypointsForSettings({ publicEntrypoints: configured });
}

const rule: Rule<"crossModuleDeepImport", EntryOptions> = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Require external consumers to use a feature module public entrypoint.",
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
    messages: {
      crossModuleDeepImport: crossModuleMessage,
    },
  },

  create(context) {
    const settings = ruleSettings(context);
    const cwd = context.cwd ?? process.cwd();
    const filename = context.physicalFilename ?? context.filename;
    if (!featuresRootForSettings(settings, cwd)) return {};

    const testClassification = classifyTestFile(filename, settings, cwd);
    // TEST-001 owns module-test to foreign-module diagnostics. Skipping owned
    // tests here prevents duplicate BOUNDARY-007 + TEST-001 reports.
    if (testClassification?.kind === "module") return {};
    const sourceFeature = testClassification
      ? null
      : featureForFile(filename, settings, cwd);
    const entrypoints = entrypointOptions(context);

    const check = (source: Node) => {
      const specifier = staticModuleSpecifier(source);
      if (specifier === null) return;

      const target = resolveEslintModule(context, specifier);
      if (!target) return;

      const targetFeature = featureForFile(target, settings, cwd);
      if (!targetFeature) return;
      const entrypoint = firstExistingFeatureEntrypoint(
        targetFeature,
        entrypoints,
      );
      if (!entrypoint) return;
      const sourcePublicApi = sourceFeature
        ? isFeatureEntrypoint(filename, sourceFeature, entrypoints)
        : false;
      const targetPublicApi = isFeatureEntrypoint(target, targetFeature, entrypoints);
      const applies = evaluateResolvedFeatureImportPolicy({
        sourceFeature,
        targetFeature,
        sourcePublicApi,
        targetPublicApi,
      }).some(({ ruleId }) => ruleId === "BOUNDARY-007");
      if (!applies) return;

      context.report({
        node: source,
        messageId: "crossModuleDeepImport",
        data: { entrypoint },
      });
    };

    return moduleDependencyVisitors(check, context);
  },
};

export default rule;
