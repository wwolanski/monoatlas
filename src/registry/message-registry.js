import { architectureMessages } from "#src/registry/architecture/index.js";
import { projectMessages } from "#src/registry/project/index.js";
import { qualityMessages } from "#src/registry/quality/index.js";
import { relativeImportMessages } from "#src/registry/relative-imports/index.js";
import { typesMessages } from "#src/registry/types/index.js";
import { typescriptMessages } from "#src/registry/typescript/index.js";
import { testsMessages } from "#src/registry/tests/index.js";

export const lintMessageRegistry = {
  types: typesMessages,
  architecture: architectureMessages,
  quality: qualityMessages,
  project: projectMessages,
  relativeImports: relativeImportMessages,
  typescript: typescriptMessages,
  tests: testsMessages,
};
