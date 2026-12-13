import { architectureMessages } from "#src/features/rules/domain/registry/architecture/index.js";
import type { RuleRegistry } from "#src/features/rules/domain/registry/model.types.js";
import { projectMessages } from "#src/features/rules/domain/registry/project/index.js";
import { qualityMessages } from "#src/features/rules/domain/registry/quality/index.js";
import { queryMessages } from "#src/features/rules/domain/registry/query/index.js";
import { reactMessages } from "#src/features/rules/domain/registry/react/index.js";
import { relativeImportMessages } from "#src/features/rules/domain/registry/relative-imports/index.js";
import { testsMessages } from "#src/features/rules/domain/registry/tests/index.js";
import { typesMessages } from "#src/features/rules/domain/registry/type-rules/index.js";
import { typescriptMessages } from "#src/features/rules/domain/registry/typescript/index.js";
import { vitestMessages } from "#src/features/rules/domain/registry/vitest/index.js";
import { xstateMessages } from "#src/features/rules/domain/registry/xstate/index.js";
import { zustandMessages } from "#src/features/rules/domain/registry/zustand/index.js";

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
} satisfies RuleRegistry;
