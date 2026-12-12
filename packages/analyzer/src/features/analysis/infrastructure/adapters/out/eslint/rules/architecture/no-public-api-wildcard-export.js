import { moduleRootForPublicApi } from "#src/features/repository/infrastructure/adapters/out/module-public-api.js";
import { architectureMessages } from "#src/features/rules/domain/registry/architecture/index.js";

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
