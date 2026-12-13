import path from "node:path";

import { AST_NODE_TYPES } from "@typescript-eslint/utils";

import { ruleSettings } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.js";
import type { Context, Node, Rule } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import {
  DEFAULT_EXTENSION_MAP,
  isConfiguredProjectFile,
  isConfiguredAliasSpecifier,
  isRelativeSpecifier,
  resolveModuleSpecifier,
  stripSpecifierQueryAndHash,
} from "#src/features/repository/typescript.js";
import { relativeImportMessages } from "#src/features/rules/index.js";

const TYPESCRIPT_SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts"]);

function cleanSpecifier(specifier: string) {
  if (specifier.startsWith("#")) return specifier.split("?", 1)[0];
  return stripSpecifierQueryAndHash(specifier);
}

function isLocalSpecifier(specifier: string, alias: unknown) {
  const cleaned = cleanSpecifier(specifier);
  return (
    isRelativeSpecifier(cleaned) ||
    isConfiguredAliasSpecifier(cleaned, alias)
  );
}

function requiredExtension(target: string, extensionMap: Record<string, string>) {
  const sourceExtension = path.extname(target).toLowerCase();
  return extensionMap[sourceExtension] ?? sourceExtension;
}

function allowedTypeScriptExtension(context: Context & { monoatlasCompilerOptions?: { allowImportingTsExtensions?: boolean } }, specifier: string, target: string) {
  const extension = path.extname(cleanSpecifier(specifier)).toLowerCase();
  if (!TYPESCRIPT_SOURCE_EXTENSIONS.has(extension) ||
      path.extname(target).toLowerCase() !== extension) return false;
  const services = context.sourceCode?.parserServices ?? context.parserServices;
  const compilerOptions = services?.program?.getCompilerOptions?.() ?? context.monoatlasCompilerOptions;
  return compilerOptions?.allowImportingTsExtensions === true;
}

const extensionSchema = [
  {
    type: "object" as const,
    properties: {
      extensionMap: {
        type: "object" as const,
        minProperties: 1,
        propertyNames: { pattern: "^\\.[A-Za-z0-9]+$" },
        additionalProperties: {
          type: "string" as const,
          pattern: "^\\.[A-Za-z0-9]+$",
        },
      },
      assetExtensions: { type: "string" as const, const: "preserve" },
    },
    additionalProperties: false,
  },
];

const rule: Rule<"missingExtension", [{ extensionMap?: Record<string, string>; assetExtensions?: "preserve" }?]> = {
  meta: {
    type: "problem",
    docs: {
      description: "Require explicit local module extensions consistent with the selected TypeScript program.",
    },
    schema: extensionSchema,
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
    const settings = ruleSettings(context);
    const filename = context.physicalFilename ?? context.filename;
    const cwd = context.cwd ?? process.cwd();

    const check = (source: Node) => {
      const specifier = "value" in source ? source.value : null;
      if (typeof specifier !== "string") return;
      const request = {
        importerPath: filename,
        specifier,
        settings,
        extensionMap,
        cwd,
      };
      const resolution = resolveModuleSpecifier(request);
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
        if (node.source.type === AST_NODE_TYPES.Literal) check(node.source);
      },
      TSImportType: (node) => check(node.source ?? node.argument),
    };
  },
};

export default rule;
