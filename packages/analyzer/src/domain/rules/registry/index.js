import { architectureMessages } from "#src/domain/rules/registry/architecture/index.js";
import { projectMessages } from "#src/domain/rules/registry/project/index.js";
import { queryMessages } from "#src/domain/rules/registry/query/index.js";
import { reactMessages } from "#src/domain/rules/registry/react/index.js";
import { qualityMessages } from "#src/domain/rules/registry/quality/index.js";
import { relativeImportMessages } from "#src/domain/rules/registry/relative-imports/index.js";
import { typesMessages } from "#src/domain/rules/registry/types/index.js";
import { typescriptMessages } from "#src/domain/rules/registry/typescript/index.js";
import { testsMessages } from "#src/domain/rules/registry/tests/index.js";
import { vitestMessages } from "#src/domain/rules/registry/vitest/index.js";
import { zustandMessages } from "#src/domain/rules/registry/zustand/index.js";
export { lintMessageRegistry } from "#src/domain/rules/registry/message-registry.js";

export {
  CHECKER_CERTAINTIES,
  EXECUTOR_INTEGRATIONS,
  defineMessage,
  withConfigurationInputs,
} from "#src/domain/rules/registry/define-message.js";
export {
  formatRuleInspection,
  collectRuleDefinitions,
  inspectRule,
  INSPECTION_API_VERSION,
  mergeRuleRegistries,
  validateRuleConfiguration,
  validateRuleRegistry,
} from "#src/domain/rules/registry/inspect-rule.js";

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
