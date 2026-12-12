import path from "node:path";

import {
  DEFAULT_EXTENSION_MAP,
  isConfiguredProjectFile,
  isConfiguredAliasSpecifier,
  isRelativeSpecifier,
  resolveModuleSpecifier,
  stripSpecifierQueryAndHash,
} from "#src/features/repository/infrastructure/adapters/out/module-specifier-resolver.js";
import { relativeImportMessages } from "#src/features/rules/domain/registry/relative-imports/index.js";

const TYPESCRIPT_SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts"]);

function cleanSpecifier(specifier) {
  if (specifier.startsWith("#")) return specifier.split("?", 1)[0];
  return stripSpecifierQueryAndHash(specifier);
}

function isLocalSpecifier(specifier, alias) {
  const cleaned = cleanSpecifier(specifier);
  return (
    isRelativeSpecifier(cleaned) ||
    isConfiguredAliasSpecifier(cleaned, alias)
  );
}

function requiredExtension(target, extensionMap) {
  const sourceExtension = path.extname(target).toLowerCase();
  return extensionMap[sourceExtension] ?? sourceExtension;
}

function allowedTypeScriptExtension(context, specifier, target) {
  const extension = path.extname(cleanSpecifier(specifier)).toLowerCase();
  if (!TYPESCRIPT_SOURCE_EXTENSIONS.has(extension) ||
      path.extname(target).toLowerCase() !== extension) return false;
  const services = context.sourceCode?.parserServices ?? context.parserServices;
  const compilerOptions = services?.program?.getCompilerOptions?.() ?? context.monoatlasCompilerOptions;
  return compilerOptions?.allowImportingTsExtensions === true;
}

export default {
  meta: {
    type: "problem",
    docs: {
      description: "Require explicit local module extensions consistent with the selected TypeScript program.",
    },
    schema: [
      {
        type: "object",
        properties: {
          extensionMap: {
            type: "object",
            minProperties: 1,
            propertyNames: { pattern: "^\\.[A-Za-z0-9]+$" },
            additionalProperties: {
              type: "string",
              pattern: "^\\.[A-Za-z0-9]+$",
            },
          },
          assetExtensions: { const: "preserve" },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      missingExtension: relativeImportMessages.missingExtension.message,
    },
  },

  create(context) {
    const options = context.options[0] ?? {};
    const extensionMap = {
      ...DEFAULT_EXTENSION_MAP,
      ...(options.extensionMap ?? {}),
    };
    const settings = context.settings?.monoatlas ?? {};
    const filename = context.physicalFilename ?? context.filename;
    const cwd = context.cwd ?? process.cwd();

    const check = (source) => {
      const specifier = source.value;
      if (typeof specifier !== "string") return;
      const resolution = resolveModuleSpecifier({
        importerPath: filename,
        specifier,
        settings,
        extensionMap,
        cwd,
      });
      if (!resolution && !isLocalSpecifier(specifier, settings.alias)) return;
      const specifierExtension = path.posix.extname(cleanSpecifier(specifier));

      if (resolution?.target) {
        if (!isConfiguredProjectFile(resolution.target, settings, cwd)) return;
        if (allowedTypeScriptExtension(context, specifier, resolution.target)) return;
        const expected = requiredExtension(resolution.target, extensionMap);
        if (specifierExtension === expected) return;
      } else if (specifierExtension !== "" && specifierExtension !== ".") {
        // Keep the historical behaviour for unresolved imports: an explicit
        // suffix is accepted when the resolver cannot choose one target.
        return;
      }

      context.report({ node: source, messageId: "missingExtension" });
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
