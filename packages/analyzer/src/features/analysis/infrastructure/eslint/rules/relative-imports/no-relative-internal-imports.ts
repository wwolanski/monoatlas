import { AST_NODE_TYPES } from "@typescript-eslint/utils";

import { ruleSettings } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.js";
import type { Node, Rule, Settings } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import { packageForFile } from "#src/features/repository/observations.js";
import { createResolverContext } from "#src/features/repository/resolver.js";
import {
  featureForFile,
  isRelativeSpecifier,
  resolveModuleSpecifier,
} from "#src/features/repository/typescript.js";
import { relativeImportMessages } from "#src/features/rules/index.js";

import type { TSESLint } from "@typescript-eslint/utils";

const RELATIVE_SPECIFIER = /^\.{1,2}(?:\/|$)/;
const DEFAULT_CANONICAL_ALIAS = "@";

function moduleForFile(filename: string, settings: Settings, cwd: string) {
  const feature = featureForFile(filename, settings, cwd);
  if (feature) return { kind: "feature", root: feature.root };
  const packageEntry = packageForFile(filename, settings, cwd);
  return packageEntry ? { kind: "package", root: packageEntry.root } : null;
}

function canonicalAliasPrefix(value: string) {
  const alias = value.trim().replace(/\/+$/, "");
  if (
    alias === "" ||
    alias.startsWith("/") ||
    RELATIVE_SPECIFIER.test(alias)
  ) {
    throw new TypeError("canonicalAlias must be a non-relative alias");
  }
  return `${alias}/`;
}

function staticSpecifier(source: Node, sourceCode: TSESLint.SourceCode) {
  if (source.type === AST_NODE_TYPES.Literal && typeof source.value === "string") {
    return source.value;
  }
  if (source.type !== AST_NODE_TYPES.TemplateLiteral) return null;

  const prefix = source.quasis[0]?.value?.cooked ?? source.quasis[0]?.value?.raw;
  if (typeof prefix !== "string" || !RELATIVE_SPECIFIER.test(prefix)) {
    return null;
  }

  // Keep interpolated imports legible without pretending their complete value
  // is statically known.
  return source.expressions.length === 0
    ? prefix
    : sourceCode.getText(source).slice(1, -1);
}

const rule: Rule<"relativeSpecifier", [{ canonicalAlias?: string; relativePolicy?: "allow-within-module" | "forbid-all" }?]> = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Require source-scoped project imports to use a canonical alias.",
    },
    schema: [
      {
        type: "object",
        properties: {
          canonicalAlias: { type: "string", minLength: 1 },
          relativePolicy: {
            type: "string",
            enum: ["forbid-all", "allow-within-module"],
            default: "forbid-all",
          },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      relativeSpecifier:
        relativeImportMessages.noRelativeInternalImports.message,
    },
  },

  create(context) {
    const sourceCode = context.sourceCode ?? context.getSourceCode();
    const configuredAlias =
      context.options[0]?.canonicalAlias ?? DEFAULT_CANONICAL_ALIAS;
    const canonicalAlias = canonicalAliasPrefix(configuredAlias);
    const relativePolicy =
      context.options[0]?.relativePolicy ?? "forbid-all";
    const configuredSettings = ruleSettings(context);
    const settings = configuredSettings.resolverContext
      ? configuredSettings
      : { ...configuredSettings, resolverContext: createResolverContext() };
    const filename = context.physicalFilename ?? context.filename;
    const cwd = context.cwd ?? process.cwd();
    const sourceModule = relativePolicy === "allow-within-module"
      ? moduleForFile(filename, settings, cwd)
      : null;

    const check = (source: Node) => {
      const specifier = staticSpecifier(source, sourceCode);
      if (specifier === null || !isRelativeSpecifier(specifier)) return;

      if (relativePolicy === "allow-within-module") {
        const request = {
          importerPath: filename,
          specifier,
          settings,
          cwd,
        };
          const resolution = resolveModuleSpecifier(request);
        if (!resolution?.target) return;
        const targetModule = moduleForFile(resolution.target, settings, cwd);
        if (
          sourceModule &&
          targetModule &&
          sourceModule.kind === targetModule.kind &&
          sourceModule.root === targetModule.root
        ) {
          return;
        }
      }

      context.report({
        node: source,
        messageId: "relativeSpecifier",
        data: { canonicalAlias, specifier },
      });
    };

    return {
      ImportDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => {
        if (node.source) check(node.source);
      },
      ImportExpression: (node) => check(node.source),
      TSImportType: (node) => check(node.source ?? node.argument),
    };
  },
};

export default rule;
