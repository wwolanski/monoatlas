import { DEFAULT_PUBLIC_ENTRYPOINTS } from "#src/domain/architecture/feature-public-entrypoints.js";
import { testsMessages } from "#src/domain/rules/registry/tests/index.js";
import { resolveEslintModule } from "#src/infrastructure/repository/eslint-module-resolver.js";
import { moduleDependencyVisitors } from "#src/infrastructure/repository/module-dependency-visitors.js";
import {
  featureForFile,
  featuresRootForSettings,
  isFeatureEntrypoint,
  staticModuleSpecifier,
} from "#src/infrastructure/repository/module-specifier-resolver.js";
import { classifyTestFile } from "#src/infrastructure/repository/test-policy.js";

const crossModuleMessage = testsMessages.crossModulePrivateImport.message;

function entrypointOptions(context) {
  return context.options[0]?.entrypoints ?? DEFAULT_PUBLIC_ENTRYPOINTS;
}

export default {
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
    const settings = context.settings?.monoatlas ?? {};
    const cwd = context.cwd ?? process.cwd();
    const filename = context.physicalFilename ?? context.filename;
    if (!featuresRootForSettings(settings, cwd)) return {};

    const classification = classifyTestFile(filename, settings, cwd);
    if (classification?.kind !== "module") return {};
    const sourceFeature = classification.feature;
    const entrypoints = entrypointOptions(context);

    const check = (source) => {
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
