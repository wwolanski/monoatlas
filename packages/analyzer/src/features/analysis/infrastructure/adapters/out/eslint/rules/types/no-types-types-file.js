import path from "node:path";

import {
  isInsideTypesDirectory,
  isTypeScriptImplementationFile,
} from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/types/type-file-utils.js";
import { typesMessages } from "#src/features/rules/domain/registry/types/index.js";

export default {
  meta: {
    type: "problem",
    docs: {
      description: "Disallow types.ts inside a types directory tree.",
    },
    schema: [],
    messages: {
      genericTypesFileName: typesMessages.genericTypesFileName.message,
    },
  },

  create(context) {
    const filename = context.physicalFilename ?? context.filename;
    if (
      !isTypeScriptImplementationFile(filename) ||
      path.basename(filename) !== "types.ts" ||
      !isInsideTypesDirectory(filename)
    )
      return {};

    return {
      Program(node) {
        context.report({
          node,
          messageId: "genericTypesFileName",
        });
      },
    };
  },
};
