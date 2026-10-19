import path from "node:path";

import { architectureMessages } from "#src/registry/index.js";
import {
  DEFAULT_PUBLIC_ENTRYPOINTS,
  featureForFile,
  featuresRootForSettings,
  isFeatureEntrypoint,
  publicEntrypointsForSettings,
  resolveModuleSpecifier,
  staticModuleSpecifier,
} from "#src/repository/module-specifier-resolver.js";
import { classifyTestFile } from "#src/testing/test-policy.js";

const noSelfMessage = architectureMessages.selfPublicEntrypointImport.message;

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
    const settings = context.settings?.repoatlas ?? {};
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
    if (isFeatureEntrypoint(sourcePath, sourceFeature, entrypoints)) return {};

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
      if (!target || target === sourcePath) return;

      const targetFeature = featureForFile(target, settings, cwd);
      if (
        !targetFeature ||
        targetFeature.root !== sourceFeature.root ||
        !isFeatureEntrypoint(target, sourceFeature, entrypoints)
      ) {
        return;
      }

      context.report({ node: source, messageId: "selfPublicEntrypointImport" });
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
