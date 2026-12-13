import { DEFAULT_PUBLIC_ENTRYPOINTS } from "#src/features/architecture/index.js";
import { classifyTestFile, moduleDependencyVisitors } from "#src/features/repository/observations.js";
import {
  featureForFile, featuresRootForSettings, isFeatureEntrypoint, resolveEslintModule,
  staticModuleSpecifier,
} from "#src/features/repository/typescript.js";
import { testsMessages } from "#src/features/rules/index.js";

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
