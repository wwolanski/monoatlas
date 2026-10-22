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
export { lintMessageRegistry } from "#src/registry/message-registry.js";

export {
  CHECKER_CERTAINTIES,
  EXECUTOR_INTEGRATIONS,
  defineMessage,
  withConfigurationInputs,
} from "#src/registry/define-message.js";
export {
  formatRuleInspection,
  collectRuleDefinitions,
  inspectRule,
  INSPECTION_API_VERSION,
  mergeRuleRegistries,
  validateRuleConfiguration,
  validateRuleRegistry,
} from "#src/registry/inspect-rule.js";

export {
  architectureMessages,
  projectMessages,
  queryMessages,
  reactMessages,
  qualityMessages,
  relativeImportMessages,
  typesMessages,
  typescriptMessages,
  testsMessages,
  vitestMessages,
  zustandMessages,
};
