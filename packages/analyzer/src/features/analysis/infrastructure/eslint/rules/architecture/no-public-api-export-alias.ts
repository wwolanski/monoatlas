import { AST_NODE_TYPES } from "@typescript-eslint/utils";

import { type Node, type Rule, ruleSettings } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.js";
import { moduleRootForPublicApi } from "#src/features/repository/typescript.js";
import { architectureMessages } from "#src/features/rules/index.js";

function nodeName(node: Node | null) {
  if (node?.type === AST_NODE_TYPES.Identifier) return node.name;
  if (node?.type === AST_NODE_TYPES.Literal) return String(node.value);
  return null;
}

const rule: Rule<"exportAlias"> = {
  meta: {
    type: "problem",
    docs: {
      description: "Disallow renamed exports from a module root public API.",
    },
    schema: [],
    messages: {
      exportAlias: architectureMessages.publicApiExportAlias.message,
    },
  },

  create(context) {
    const filename = context.physicalFilename ?? context.filename;
    if (!moduleRootForPublicApi(filename, ruleSettings(context))) return {};

    return {
      ExportNamedDeclaration(node) {
        for (const specifier of node.specifiers) {
          if (specifier.type !== AST_NODE_TYPES.ExportSpecifier) continue;
          const localName = nodeName(specifier.local);
          const exportedName = nodeName(specifier.exported);
          if (!localName || !exportedName || localName === exportedName)
            continue;

          context.report({
            node: specifier,
            messageId: "exportAlias",
            data: { exportedName, localName },
          });
        }
      },
    };
  },
};

export default rule;
