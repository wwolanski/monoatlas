import path from "node:path";

import { evaluateResolvedFeatureImportPolicy } from "#src/features/analysis/infrastructure/eslint/feature-import-policy.js";
import { moduleDependencyVisitors } from "#src/features/analysis/infrastructure/eslint/module-dependency-visitors.js";
import { ruleSettings } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.js";
import type { EntryOptions, Node, Rule } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import { DEFAULT_PUBLIC_ENTRYPOINTS } from "#src/features/architecture/index.js";
import { classifyTestFile } from "#src/features/repository/observations.js";
import {
  featureForFile, featuresRootForSettings, isFeatureEntrypoint, publicEntrypointsForSettings,
  resolveEslintModule, staticModuleSpecifier,
} from "#src/features/repository/typescript.js";
import { architectureMessages } from "#src/features/rules/index.js";

import type { TSESLint } from "@typescript-eslint/utils";

const noSelfMessage = architectureMessages.selfPublicEntrypointImport.message;

function entrypointOptions(context: TSESLint.RuleContext<string, EntryOptions>) {
  const configured =
    ruleSettings(context).publicEntrypoints ??
    context.options[0]?.entrypoints ??
    DEFAULT_PUBLIC_ENTRYPOINTS;
  return publicEntrypointsForSettings({ publicEntrypoints: configured });
}

const rule: Rule<"selfPublicEntrypointImport", EntryOptions> = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow feature modules from importing through their own public entrypoints.",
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
      selfPublicEntrypointImport: noSelfMessage,
    },
  },

  create(context) {
    const settings = ruleSettings(context);
    const cwd = context.cwd ?? process.cwd();
    const filename = context.physicalFilename ?? context.filename;
    if (!featuresRootForSettings(settings, cwd)) return {};

    const testClassification = classifyTestFile(filename, settings, cwd);
    if (testClassification?.kind === "external") return {};
    const sourceFeature =
      testClassification?.feature ?? featureForFile(filename, settings, cwd);
    if (!sourceFeature) return {};
    const sourcePath =
      typeof filename === "string" && filename !== "<input>" && filename !== "<text>"
        ? path.normalize(path.isAbsolute(filename) ? filename : path.resolve(cwd, filename))
        : null;
    const entrypoints = entrypointOptions(context);
    const check = (source: Node) => {
      const specifier = staticModuleSpecifier(source);
      if (specifier === null) return;

      const target = resolveEslintModule(context, specifier);
      if (!target || target === sourcePath) return;

      const targetFeature = featureForFile(target, settings, cwd);
      if (!targetFeature) return;
      const sourcePublicApi = !!sourcePath && isFeatureEntrypoint(sourcePath, sourceFeature, entrypoints);
      const targetPublicApi = isFeatureEntrypoint(target, targetFeature, entrypoints);
      const applies = evaluateResolvedFeatureImportPolicy({
        sourceFeature,
        targetFeature,
        sourcePublicApi,
        targetPublicApi,
      }).some(({ ruleId }) => ruleId === "BOUNDARY-016");
      if (!applies) return;

      context.report({ node: source, messageId: "selfPublicEntrypointImport" });
    };

    return moduleDependencyVisitors(check, context);
  },
};

export default rule;
