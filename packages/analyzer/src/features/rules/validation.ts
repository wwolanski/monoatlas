export { comparePolicyControls } from "#src/features/rules/domain/change-policy.js";
export { GENERATED_NOOP_EXTENSION_SOURCE, defineRepoExtension, normalizeExtensionRules } from "#src/features/rules/domain/extensions.js";
export type { ExtensionSelection } from "#src/features/rules/domain/extensions.types.js";
export {
  collectRuleDefinitions, formatRuleInspection, inspectRule, mergeRuleRegistries,
  validateRuleConfiguration, validateRuleData, validateRuleRegistry,
} from "#src/features/rules/domain/registry/inspect-rule.js";
