import { type Rule, ruleSettings } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.js";
import { moduleRootForPublicApi } from "#src/features/repository/typescript.js";
import { architectureMessages } from "#src/features/rules/index.js";

const rule: Rule<"wildcardExport"> = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow wildcard re-exports from a module root public API.",
    },
    schema: [],
    messages: {
      wildcardExport: architectureMessages.publicApiWildcardExport.message,
    },
  },

  create(context) {
    const filename = context.physicalFilename ?? context.filename;
    if (!moduleRootForPublicApi(filename, ruleSettings(context))) return {};

    return {
      ExportAllDeclaration(node) {
        if (node.exported) return;
        context.report({ node, messageId: "wildcardExport" });
      },
    };
  },
};

export default rule;
