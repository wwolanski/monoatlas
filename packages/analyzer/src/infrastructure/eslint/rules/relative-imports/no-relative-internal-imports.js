import { relativeImportMessages } from "#src/domain/rules/registry/index.js";
import {
  featureForFile,
  isRelativeSpecifier,
  resolveModuleSpecifier,
} from "#src/infrastructure/repository/module-specifier-resolver.js";

const RELATIVE_SPECIFIER = /^\.{1,2}(?:\/|$)/;
const DEFAULT_CANONICAL_ALIAS = "@";

function canonicalAliasPrefix(value) {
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

function staticSpecifier(source, sourceCode) {
  if (source.type === "Literal" && typeof source.value === "string") {
    return source.value;
  }
  if (source.type !== "TemplateLiteral") return null;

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

export default {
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
    const settings = context.settings?.repoatlas ?? {};
    const filename = context.physicalFilename ?? context.filename;
    const cwd = context.cwd ?? process.cwd();

    const check = (source) => {
      const specifier = staticSpecifier(source, sourceCode);
      if (specifier === null || !isRelativeSpecifier(specifier)) return;

      if (relativePolicy === "allow-within-module") {
        const sourceFeature = featureForFile(filename, settings, cwd);
        const resolution = resolveModuleSpecifier({
          importerPath: filename,
          specifier,
          settings,
          cwd,
        });
        if (!resolution?.target) return;
        const targetFeature = resolution?.target
          ? featureForFile(resolution.target, settings, cwd)
          : null;
        if (
          sourceFeature &&
          targetFeature &&
          sourceFeature.root === targetFeature.root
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
