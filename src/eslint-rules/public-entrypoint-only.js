import { architectureMessages } from "#src/registry/index.js";
import {
  DEFAULT_PUBLIC_ENTRYPOINTS,
  featureForFile,
  featuresRootForSettings,
  hasExistingFeatureEntrypoint,
  isFeatureEntrypoint,
  mirroredTestFeatureForFile,
  resolveModuleSpecifier,
  staticModuleSpecifier,
} from "#src/eslint-rules/module-specifier-resolver.js";

const crossModuleMessage = architectureMessages.crossModuleDeepImport.message;

function entrypointOptions(context) {
  const configured = context.options[0]?.entrypoints;
  return configured ?? DEFAULT_PUBLIC_ENTRYPOINTS;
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
          allowMirroredTestInternals: { type: "boolean" },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      crossModuleDeepImport: crossModuleMessage,
    },
  },

  create(context) {
    const settings = context.settings?.repoatlas ?? {};
    const cwd = context.cwd ?? process.cwd();
    const filename = context.physicalFilename ?? context.filename;
    if (!featuresRootForSettings(settings, cwd)) return {};

    const sourceFeature =
      featureForFile(filename, settings, cwd) ??
      (context.options[0]?.allowMirroredTestInternals
        ? mirroredTestFeatureForFile(filename, settings, cwd)
        : null);
    const entrypoints = entrypointOptions(context);

    const check = (source) => {
      const specifier = staticModuleSpecifier(source);
      if (specifier === null) return;

      const resolution = resolveModuleSpecifier({
        importerPath: filename,
        specifier,
        settings,
        cwd,
      });
      const target = resolution?.target;
      if (!target) return;

      const targetFeature = featureForFile(target, settings, cwd);
      if (!targetFeature || !hasExistingFeatureEntrypoint(targetFeature, entrypoints)) {
        return;
      }
      if (sourceFeature?.root === targetFeature.root) return;
      if (isFeatureEntrypoint(target, targetFeature, entrypoints)) return;

      context.report({ node: source, messageId: "crossModuleDeepImport" });
    };

    return {
      ImportDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => {
        if (node.source) check(node.source);
      },
      ImportExpression: (node) => {
        if (node.source.type === "Literal") check(node.source);
      },
      TSImportType: (node) => check(node.source ?? node.argument),
    };
  },
};
