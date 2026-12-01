import path from "node:path";

import { typesMessages } from "#src/domain/rules/registry/types/index.js";
import {
  isInsideTypesDirectory,
  isTypeScriptImplementationFile,
} from "#src/infrastructure/eslint/rules/types/type-file-utils.js";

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
