import { architectureMessages } from "./architecture/index.js";
import { relativeImportMessages } from "./relative-imports/index.js";
import { typesMessages } from "./types/index.js";
import { typescriptMessages } from "./typescript/index.js";

export {
  architectureMessages,
  relativeImportMessages,
  typesMessages,
  typescriptMessages,
};

export const lintMessageRegistry = {
  types: typesMessages,
  architecture: architectureMessages,
  relativeImports: relativeImportMessages,
  typescript: typescriptMessages,
};
