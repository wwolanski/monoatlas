import { architectureMessages } from "#src/registry/index.js";
import {
  DEFAULT_PUBLIC_ENTRYPOINTS,
  firstExistingFeatureEntrypoint,
  featureForFile,
  featuresRootForSettings,
  isFeatureEntrypoint,
  publicEntrypointsForSettings,
  resolveModuleSpecifier,
  staticModuleSpecifier,
} from "#src/repository/module-specifier-resolver.js";
import { classifyTestFile } from "#src/testing/test-policy.js";

const crossModuleMessage = architectureMessages.crossModuleDeepImport.message;

function entrypointOptions(context) {
  const configured =
    context.settings?.repoatlas?.publicEntrypoints ??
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
    const settings = context.settings?.repoatlas ?? {};
    const cwd = context.cwd ?? process.cwd();
    const filename = context.physicalFilename ?? context.filename;
    if (!featuresRootForSettings(settings, cwd)) return {};

    const testClassification = classifyTestFile(filename, settings, cwd);
    // TEST-001 owns module-test to foreign-module diagnostics. Skipping owned
    // tests here prevents duplicate ARCH-007 + TEST-001 reports.
    if (testClassification?.kind === "module") return {};
    const sourceFeature = testClassification
      ? null
      : featureForFile(filename, settings, cwd);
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
      if (!targetFeature) return;
      const entrypoint = firstExistingFeatureEntrypoint(
        targetFeature,
        entrypoints,
      );
      if (!entrypoint) return;
      if (sourceFeature?.root === targetFeature.root) return;
      if (isFeatureEntrypoint(target, targetFeature, entrypoints)) return;

      context.report({
        node: source,
        messageId: "crossModuleDeepImport",
        data: { entrypoint },
      });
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
