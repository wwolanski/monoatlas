import { architectureMessages } from "./architecture/index.js";
import { projectMessages } from "./project/index.js";
import { qualityMessages } from "./quality/index.js";
import { relativeImportMessages } from "./relative-imports/index.js";
import { typesMessages } from "./types/index.js";
import { typescriptMessages } from "./typescript/index.js";

export {
  CHECKER_CERTAINTIES,
  EXECUTOR_INTEGRATIONS,
  defineMessage,
} from "./define-message.js";

export {
  architectureMessages,
  projectMessages,
  qualityMessages,
  relativeImportMessages,
  typesMessages,
  typescriptMessages,
};

export const lintMessageRegistry = {
  types: typesMessages,
  architecture: architectureMessages,
  quality: qualityMessages,
  project: projectMessages,
  relativeImports: relativeImportMessages,
  typescript: typescriptMessages,
};
