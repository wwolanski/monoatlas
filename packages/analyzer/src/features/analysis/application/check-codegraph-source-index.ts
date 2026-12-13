import type { Rules, WorkspaceError, WorkspaceRecord } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { createExecutionRecord } from "#src/features/analysis/domain/execution-evidence.js";
import { CODEGRAPH_GITIGNORE_PATH, missingCodeGraphPatterns } from "#src/features/architecture/primitives.js";
import { checkerCertainties, createDiagnostic } from "#src/features/diagnostics/index.js";
import { getRuleControl, isRuleExcepted } from "#src/features/rules/controls.js";
import { codeGraphSourceIndexRules } from "#src/features/rules/index.js";

type Diagnostic = ReturnType<typeof createDiagnostic>;
interface IndexResult {
  diagnostics: Diagnostic[];
  errors: WorkspaceError[];
  execution: WorkspaceRecord[];
}

export function checkCodeGraphSourceIndex(
  readGitignore: (root: string) => string | null,
  { root, rules, selected }: { root: string; rules: Rules; selected: boolean },
): IndexResult {
  const checks = Object.values(codeGraphSourceIndexRules).map((definition) => {
    const ruleId = definition.code;
    const control = getRuleControl(rules, ruleId);
    const status = !selected ? "not-selected" : !control.enabled ? "disabled"
      : isRuleExcepted(rules, ruleId, CODEGRAPH_GITIGNORE_PATH) ? "excepted" : "completed";
    return { definition, ruleId, control, status } as const;
  });
  const active = checks.some(({ status }) => status === "completed");
  const diagnostics: Diagnostic[] = [];
  const errors: WorkspaceError[] = [];
  let failure: { kind: "provider"; message: string } | undefined;
  if (active) {
    try {
      const missing = new Map(missingCodeGraphPatterns(readGitignore(root)).map(({ ruleId, pattern }) => [ruleId, pattern]));
      for (const { definition, ruleId, control, status } of checks) {
        if (status !== "completed" || !missing.has(ruleId)) continue;
        const certainty = checkerCertainties.find((value) => value === definition.certainty);
        if (!certainty) throw new TypeError(`Unknown diagnostic certainty: ${definition.certainty}`);
        diagnostics.push(createDiagnostic({
          ruleId,
          capability: definition.capability ?? "",
          provider: { id: "monoatlas", rule: definition.executors[0].rule, version: "1" },
          severity: control.severity ?? definition.defaultSeverity,
          certainty,
          location: { file: CODEGRAPH_GITIGNORE_PATH, line: 1, column: 1 },
          message: definition.message,
          evidence: { missingPattern: missing.get(ruleId) },
          fix: { available: false, automatic: false },
        }));
      }
    } catch (error) {
      const message = error && typeof error === "object" && "message" in error && typeof error.message === "string"
        ? error.message : String(error);
      failure = { kind: "provider", message };
      errors.push({ stage: "codegraph-source-index", code: "provider-error", field: CODEGRAPH_GITIGNORE_PATH, message: failure.message });
    }
  }
  const execution = checks.map<WorkspaceRecord>(({ definition, ruleId, status }) => {
    const ran = status === "completed";
    const executor = definition.executors[0];
    const record = createExecutionRecord({
      executor: { provider: executor.provider, integration: executor.integration, rule: executor.rule },
      ruleId,
      status: ran && failure ? "failed" : status,
      scope: { kind: "paths", paths: ran ? [CODEGRAPH_GITIGNORE_PATH] : [],
        coverage: ran && !failure ? "observed" : "unknown",
        description: "Checks the CodeGraph opt-in line in the repository root .gitignore." },
    });
    return {
      executor: record.executor, ruleId, status: record.status, scope: record.scope,
      ...(ran && failure ? { error: failure } : {}),
      owner: { kind: "repository" },
    };
  });
  return { diagnostics, errors, execution };
}
