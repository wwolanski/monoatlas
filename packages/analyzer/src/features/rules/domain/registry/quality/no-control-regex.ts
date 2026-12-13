import { withProjectionLimitation } from "#src/features/rules/domain/registry/architecture-metadata.js";
import { defineMessage, withConfigurationInputs } from "#src/features/rules/domain/registry/define-message.js";

const definition = defineMessage({
  code: "QUALITY-002",
  summary: "Regular expressions must not contain literal or escaped ASCII control characters.",
  reason: "Control characters are easy to introduce accidentally and make regular expressions difficult to review.",
  fix: "Remove the unintended control-character code point or use an explicit input-validation operation for the required character constraint.",
  capability: "code.regex.control-characters",
  certainty: "deterministic",
  provider: "eslint",
  tags: ["quality", "deterministic"],
  defaultSeverity: "error",
  executors: [{
    provider: "eslint",
    integration: "core-rule",
    rule: "no-control-regex",
    messageIds: ["unexpected"],
    file: "src/features/analysis/infrastructure/adapters/out/eslint/base-eslint-config.js",
  }],
});

export const noControlRegex = withProjectionLimitation(withConfigurationInputs(definition, [
  {
    path: "ESLint base recommended rules",
    role: "checker-selection",
    description: "The workspace lint configuration enables ESLint's recommended core rules, including no-control-regex.",
  },
  {
    path: "ESLint file selection",
    role: "analysis-scope",
    description: "Limits the diagnostic to repository JavaScript and TypeScript files selected for linting.",
  },
]), "This core ESLint rule checks regular-expression syntax in selected source files. It does not infer whether a control character is intentional and does not depend on architecture decisions or spatial policy effects.");
