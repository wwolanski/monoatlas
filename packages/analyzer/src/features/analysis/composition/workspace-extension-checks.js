import { isRepositoryNativeCheckSelected } from "#src/features/analysis/application/command-selection.js";
import { createExecutionRecord } from "#src/features/analysis/application/execution-evidence.js";
import { runExtensionCheck } from "#src/features/analysis/infrastructure/adapters/out/extensions/extension-check.js";
import { createDiagnostic } from "#src/features/diagnostics/domain/diagnostic.js";
import { collectRuleDefinitions } from "#src/features/rules/domain/registry/inspect-rule.js";
import { getRuleControl } from "#src/features/rules/domain/rule-controls.js";

/** Run declared repository checks with registry-backed diagnostics and explicit evidence. */
export async function runWorkspaceExtensionChecks({ root, config, extension, command, eslintArgs = [] } = {}) {
  const checks = extension?.checks ?? [];
  const registry = extension?.registry ?? {};
  const definitions = new Map(collectRuleDefinitions(registry).map(({ definition }) => [definition.code, definition]));
  const diagnostics = [];
  const errors = [];
  const execution = [];
  const observations = new Map();
  const record = (fields) => execution.push({ ...createExecutionRecord(fields), owner: { kind: "repository" } });
  const selected = isRepositoryNativeCheckSelected(command, eslintArgs);
  for (const check of checks) {
    const executors = definitions.get(check.ruleId)?.executors ?? [];
    const executor = executors.find(({ integration, rule }) => integration === "repository-check" && rule === check.name) ??
      { provider: "monoatlas", integration: "repository-check", rule: check.name };
    const control = getRuleControl(config.tooling.rules, check.ruleId);
    const scope = { kind: "repository", paths: [], coverage: "unknown", description: `Repository extension check ${check.name}.` };
    if (!selected) {
      record({ executor, ruleId: check.ruleId, status: "not-selected", scope,
        error: { kind: "command-selection", message: `Not selected for ${command}.` } });
      continue;
    }
    if (!control.enabled) {
      record({ executor, ruleId: check.ruleId, status: "disabled", scope });
      continue;
    }
    const result = await runExtensionCheck(check, { root, ruleControls: config.tooling.rules, observations });
    if (result.error) {
      errors.push({ stage: "extension-check", code: "provider-error", message: result.output });
      record({ executor, ruleId: check.ruleId, status: "failed", scope,
        error: { kind: "provider", message: result.output } });
      continue;
    }
    if (!result.ok) {
      const definition = definitions.get(check.ruleId);
      diagnostics.push(createDiagnostic({ ruleId: check.ruleId,
        capability: definition?.capability ?? `repository.extension.${check.ruleId.toLowerCase()}`,
        provider: { id: "monoatlas", rule: check.name, version: "1" },
        severity: control.severity ?? definition?.defaultSeverity ?? "error",
        certainty: definition?.certainty ?? "static-approximation",
        message: result.output,
        evidence: { check: check.name },
        fix: { available: false, automatic: false },
      }));
    }
    record({ executor, ruleId: check.ruleId, status: "completed", scope });
  }
  return { diagnostics, errors, execution };
}
