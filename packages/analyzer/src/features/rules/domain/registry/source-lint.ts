import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import type { RuleDefinition, RuleSchema } from "#src/features/rules/domain/registry/model.types.js";
import { closedParametersSchema } from "#src/features/rules/domain/registry/parameter-schemas.js";

interface Requirement {
  code: string;
  rule: string;
  summary: string;
  reason: string;
  fix: string;
  limit: string;
  input?: string;
  subject?: string;
  parameters?: Record<string, RuleSchema>;
}

/** A native requirement has no implicit ESLint equivalent or public provider switches. */
export function sourceLintRule({ code, rule, summary, reason, fix, limit, input, subject, parameters }: Requirement): RuleDefinition {
  const schema = closedParametersSchema(parameters);
  const defaults = Object.fromEntries(Object.entries(parameters ?? {}).map(([key, property]) => [key, property.default]));
  return defineMessage({
    code, summary, reason, fix, details: [limit], subject: subject ?? "source-code",
    parametersSchema: schema, defaultSeverity: "warning", certainty: parameters ? "heuristic" : "static-approximation",
    capability: "code." + rule.replace("/", "."), tags: ["source", "oxlint"],
    configuration: {
      architecture: { status: "unmapped", effects: [], reason: "Owner source selection and static file facts determine this requirement." },
      inputs: [{ path: "paths.source", role: "scope", description: "Production source files of the selected owner." },
        ...(input ? [{ path: input, role: "checker-fact", description: limit }] : [])],
      optionsSchema: { ...schema, default: defaults },
      examples: [{ description: "Default control at tooling.rules." + code,
        config: { enabled: true, severity: "warning", exceptions: [], options: defaults } }],
    },
    executors: [{ provider: "oxlint", integration: "native", rule, file: "src/features/analysis/infrastructure/eslint/oxlint-runner.js" }],
  });
}
