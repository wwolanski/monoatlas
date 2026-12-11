import { architectureMessages } from "#src/domain/rules/registry/architecture/index.js";
import { moduleRootForPublicApi } from "#src/infrastructure/repository/module-public-api.js";

export default {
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
    if (!moduleRootForPublicApi(filename, context.settings?.monoatlas)) return {};

    return {
      ExportAllDeclaration(node) {
        if (node.exported) return;
        context.report({ node, messageId: "wildcardExport" });
      },
    };
  },
};
