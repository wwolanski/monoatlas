import { evaluateResolvedFeatureImportPolicy } from "#src/features/analysis/infrastructure/adapters/out/eslint/feature-import-policy.js";
import { DEFAULT_PUBLIC_ENTRYPOINTS } from "#src/features/architecture/domain/feature-public-entrypoints.js";
import { resolveEslintModule } from "#src/features/repository/infrastructure/adapters/out/eslint-module-resolver.js";
import { moduleDependencyVisitors } from "#src/features/repository/infrastructure/adapters/out/module-dependency-visitors.js";
import {
  firstExistingFeatureEntrypoint,
  featureForFile,
  featuresRootForSettings,
  isFeatureEntrypoint,
  publicEntrypointsForSettings,
  staticModuleSpecifier,
} from "#src/features/repository/infrastructure/adapters/out/module-specifier-resolver.js";
import { classifyTestFile } from "#src/features/repository/infrastructure/adapters/out/test-policy.js";
import { architectureMessages } from "#src/features/rules/domain/registry/architecture/index.js";

const crossModuleMessage = architectureMessages.crossModuleDeepImport.message;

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
    const settings = context.settings?.monoatlas ?? {};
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

    const check = (source) => {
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
