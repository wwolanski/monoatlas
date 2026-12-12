import { createExecutionRecord } from "#src/features/analysis/application/execution-evidence.js";
import { CODEGRAPH_GITIGNORE_PATH, missingCodeGraphPatterns } from "#src/features/architecture/domain/codegraph-source-index.js";
import { createDiagnostic } from "#src/features/diagnostics/domain/diagnostic.js";
import { codeGraphSourceIndexRules } from "#src/features/rules/domain/registry/project/codegraph-source-index.js";
import { getRuleControl, isRuleExcepted } from "#src/features/rules/domain/rule-controls.js";

export function checkCodeGraphSourceIndex(readGitignore, { root, rules, selected }) {
  const checks = Object.values(codeGraphSourceIndexRules).map((definition) => {
    const ruleId = definition.code;
    const control = getRuleControl(rules, ruleId);
    const status = !selected ? "not-selected" : !control.enabled ? "disabled"
      : isRuleExcepted(rules, ruleId, CODEGRAPH_GITIGNORE_PATH) ? "excepted" : "completed";
    return { definition, ruleId, control, status };
  });
  const active = checks.some(({ status }) => status === "completed");
  const diagnostics = [];
  const errors = [];
  let failure;
  if (active) {
    try {
      const missing = new Map(missingCodeGraphPatterns(readGitignore(root)).map(({ ruleId, pattern }) => [ruleId, pattern]));
      for (const { definition, ruleId, control, status } of checks) {
        if (status !== "completed" || !missing.has(ruleId)) continue;
        diagnostics.push(createDiagnostic({
          ruleId,
          capability: definition.capability,
          provider: { id: "monoatlas", rule: definition.executors[0].rule, version: "1" },
          severity: control.severity ?? definition.defaultSeverity,
          certainty: definition.certainty,
          location: { file: CODEGRAPH_GITIGNORE_PATH, line: 1, column: 1 },
          message: definition.message,
          evidence: { missingPattern: missing.get(ruleId) },
          fix: { available: false, automatic: false },
        }));
      }
    } catch (error) {
      failure = { kind: "provider", message: error.message };
      errors.push({ stage: "codegraph-source-index", code: "provider-error", field: CODEGRAPH_GITIGNORE_PATH, message: error.message });
    }
  }
  const execution = checks.map(({ definition, ruleId, status }) => {
    const ran = status === "completed";
    const executor = definition.executors[0];
    return {
      ...createExecutionRecord({
        executor: { provider: executor.provider, integration: executor.integration, rule: executor.rule },
        ruleId,
        status: ran && failure ? "failed" : status,
        scope: { kind: "paths", paths: ran ? [CODEGRAPH_GITIGNORE_PATH] : [],
          coverage: ran && !failure ? "observed" : "unknown",
          description: "Checks the CodeGraph opt-in line in the repository root .gitignore." },
        error: ran ? failure : undefined,
      }),
      owner: { kind: "repository" },
    };
  });
  return { diagnostics, errors, execution };
}
