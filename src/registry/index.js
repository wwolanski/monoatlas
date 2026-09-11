import { architectureMessages } from "./architecture/index.js";
import { relativeImportMessages } from "./relative-imports/index.js";
import { typesMessages } from "./types/index.js";
import { typescriptMessages } from "./typescript/index.js";
import { repositoryPolicyMessages } from "../../repo-specific/registry/index.js";

export {
  architectureMessages,
  relativeImportMessages,
  repositoryPolicyMessages,
  typesMessages,
  typescriptMessages,
};

export const lintMessageRegistry = {
  types: typesMessages,
  architecture: architectureMessages,
  repository: repositoryPolicyMessages,
  relativeImports: relativeImportMessages,
  typescript: typescriptMessages,
};
