import path from "node:path";

import { relativeImportMessages } from "#src/domain/rules/registry/relative-imports/index.js";
import {
  DEFAULT_EXTENSION_MAP,
  hasSpecifierExtension,
  isConfiguredProjectFile,
  isConfiguredAliasSpecifier,
  isRelativeSpecifier,
  resolveModuleSpecifier,
  stripSpecifierQueryAndHash,
} from "#src/infrastructure/repository/module-specifier-resolver.js";

const TYPESCRIPT_SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts"]);

function isLocalSpecifier(specifier, alias) {
  const cleanSpecifier = stripSpecifierQueryAndHash(specifier);
  return (
    isRelativeSpecifier(cleanSpecifier) ||
    isConfiguredAliasSpecifier(cleanSpecifier, alias)
  );
}

function requiredExtension(target, extensionMap) {
  const sourceExtension = path.extname(target).toLowerCase();
  return extensionMap[sourceExtension] ?? sourceExtension;
}

function allowedTypeScriptExtension(context, specifier, target) {
  const extension = path.extname(stripSpecifierQueryAndHash(specifier)).toLowerCase();
  if (!TYPESCRIPT_SOURCE_EXTENSIONS.has(extension) ||
      path.extname(target).toLowerCase() !== extension) return false;
  const services = context.sourceCode?.parserServices ?? context.parserServices;
  const compilerOptions = services?.program?.getCompilerOptions?.() ?? context.repoatlasCompilerOptions;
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
    const settings = context.settings?.repoatlas ?? {};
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
      const cleanSpecifier = stripSpecifierQueryAndHash(specifier);
      const specifierExtension = path.posix.extname(cleanSpecifier);

      if (resolution?.target) {
        if (!isConfiguredProjectFile(resolution.target, settings, cwd)) return;
        if (allowedTypeScriptExtension(context, specifier, resolution.target)) return;
        const expected = requiredExtension(resolution.target, extensionMap);
        if (specifierExtension === expected) return;
      } else if (hasSpecifierExtension(specifier)) {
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
