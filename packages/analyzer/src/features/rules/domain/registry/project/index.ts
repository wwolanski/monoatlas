import { repeatedArchitectureChoice, sharedArchitectureAlias, yamlAnchorNames } from "#src/features/rules/domain/registry/operation-contracts.js";
import { projectArchitectureMessages, sourceDirectoryMessage } from "#src/features/rules/domain/registry/project/architecture-messages.js";
import { codeGraphSourceIndexRules } from "#src/features/rules/domain/registry/project/codegraph-source-index.js";
import { dependencyProjectMessages } from "#src/features/rules/domain/registry/project/dependency-messages.js";
import { trackedArchitectureMarkerRule } from "#src/features/rules/domain/registry/project/tracked-architecture-marker.js";
import { untouchedSeedTemplateRule } from "#src/features/rules/domain/registry/project/untouched-seed-template.js";

export const projectMessages = {
  trackedArchitectureMarker: trackedArchitectureMarkerRule,
  untouchedSeedTemplate: untouchedSeedTemplateRule,
  "TOOLING-013": yamlAnchorNames,
  "TOOLING-014": repeatedArchitectureChoice,
  "TOOLING-015": sharedArchitectureAlias,
  ...codeGraphSourceIndexRules,
  ...projectArchitectureMessages,
  ...dependencyProjectMessages,
  sourceDirectory: sourceDirectoryMessage,
};
