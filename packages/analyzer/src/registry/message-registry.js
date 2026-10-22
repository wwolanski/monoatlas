import { architectureMessages } from "#src/registry/architecture/index.js";
import { projectMessages } from "#src/registry/project/index.js";
import { queryMessages } from "#src/registry/query/index.js";
import { reactMessages } from "#src/registry/react/index.js";
import { qualityMessages } from "#src/registry/quality/index.js";
import { relativeImportMessages } from "#src/registry/relative-imports/index.js";
import { typesMessages } from "#src/registry/types/index.js";
import { typescriptMessages } from "#src/registry/typescript/index.js";
import { testsMessages } from "#src/registry/tests/index.js";
import { vitestMessages } from "#src/registry/vitest/index.js";
import { zustandMessages } from "#src/registry/zustand/index.js";
import { xstateMessages } from "#src/registry/xstate/index.js";

export const lintMessageRegistry = {
  types: typesMessages,
  architecture: architectureMessages,
  quality: qualityMessages,
  project: projectMessages,
  query: queryMessages,
  react: reactMessages,
  relativeImports: relativeImportMessages,
  typescript: typescriptMessages,
  tests: testsMessages,
  vitest: vitestMessages,
  zustand: zustandMessages,
  xstate: xstateMessages,
};
