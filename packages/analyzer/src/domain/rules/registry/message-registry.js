import { architectureMessages } from "#src/domain/rules/registry/architecture/index.js";
import { projectMessages } from "#src/domain/rules/registry/project/index.js";
import { qualityMessages } from "#src/domain/rules/registry/quality/index.js";
import { queryMessages } from "#src/domain/rules/registry/query/index.js";
import { reactMessages } from "#src/domain/rules/registry/react/index.js";
import { relativeImportMessages } from "#src/domain/rules/registry/relative-imports/index.js";
import { testsMessages } from "#src/domain/rules/registry/tests/index.js";
import { typesMessages } from "#src/domain/rules/registry/types/index.js";
import { typescriptMessages } from "#src/domain/rules/registry/typescript/index.js";
import { vitestMessages } from "#src/domain/rules/registry/vitest/index.js";
import { xstateMessages } from "#src/domain/rules/registry/xstate/index.js";
import { zustandMessages } from "#src/domain/rules/registry/zustand/index.js";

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
