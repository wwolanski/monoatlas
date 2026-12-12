import path from "node:path";

import { evaluateResolvedFeatureImportPolicy } from "#src/features/analysis/infrastructure/adapters/out/eslint/feature-import-policy.js";
import { DEFAULT_PUBLIC_ENTRYPOINTS } from "#src/features/architecture/domain/feature-public-entrypoints.js";
import { resolveEslintModule } from "#src/features/repository/infrastructure/adapters/out/eslint-module-resolver.js";
import { moduleDependencyVisitors } from "#src/features/repository/infrastructure/adapters/out/module-dependency-visitors.js";
import {
  featureForFile,
  featuresRootForSettings,
  isFeatureEntrypoint,
  publicEntrypointsForSettings,
  staticModuleSpecifier,
} from "#src/features/repository/infrastructure/adapters/out/module-specifier-resolver.js";
import { classifyTestFile } from "#src/features/repository/infrastructure/adapters/out/test-policy.js";
import { architectureMessages } from "#src/features/rules/domain/registry/architecture/index.js";

const noSelfMessage = architectureMessages.selfPublicEntrypointImport.message;

function entrypointOptions(context) {
  const configured =
    context.settings?.monoatlas?.publicEntrypoints ??
    context.options[0]?.entrypoints ??
    DEFAULT_PUBLIC_ENTRYPOINTS;
  return publicEntrypointsForSettings({ publicEntrypoints: configured });
}

export default {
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
    const settings = context.settings?.monoatlas ?? {};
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
    const check = (source) => {
      const specifier = staticModuleSpecifier(source);
      if (specifier === null) return;

      const target = resolveEslintModule(context, specifier);
      if (!target || target === sourcePath) return;

      const targetFeature = featureForFile(target, settings, cwd);
      if (!targetFeature) return;
      const sourcePublicApi = isFeatureEntrypoint(sourcePath, sourceFeature, entrypoints);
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
