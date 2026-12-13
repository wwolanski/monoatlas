import path from "node:path";

import type { Rule } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import {
  isInsideTypesDirectory,
  isTypeScriptImplementationFile,
} from "#src/features/analysis/infrastructure/eslint/rules/type-rules/type-file-utils.js";
import { typesMessages } from "#src/features/rules/index.js";

const rule: Rule<"genericTypesFileName"> = {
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

export default rule;
