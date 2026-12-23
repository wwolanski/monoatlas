import { isRepositoryNativeCheckSelected } from "#src/features/analysis/application/command-selection.js";
import type { ProviderOutput, WorkspaceOperations, WorkspaceRecord } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { createExecutionRecord } from "#src/features/analysis/domain/execution-evidence.js";
import { runExtensionCheck } from "#src/features/analysis/infrastructure/extensions/extension-check.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { getRuleControl } from "#src/features/rules/controls.js";
import { collectRuleDefinitions } from "#src/features/rules/validation.js";

type ExtensionInput = Parameters<NonNullable<WorkspaceOperations["runExtensionChecks"]>>[0];
type ExtensionOutput = Pick<ProviderOutput, "diagnostics" | "errors" | "execution">;

/** Run declared repository checks with registry-backed diagnostics and explicit evidence. */
export async function runWorkspaceExtensionChecks({
  root, config, extension, command, eslintArgs = [], signal, inventory,
}: ExtensionInput): Promise<ExtensionOutput> {
  const checks = extension?.checks ?? [];
  const registry = extension?.registry ?? {};
  const definitions = new Map(collectRuleDefinitions(registry).map(({ definition }) => [definition.code, definition]));
  const diagnostics = [];
  const errors = [];
  const execution: WorkspaceRecord[] = [];
  const observations = new Map();
  const record = (fields: Parameters<typeof createExecutionRecord>[0] & Pick<WorkspaceRecord, "error">) =>
    execution.push({ ...createExecutionRecord(fields), owner: { kind: "repository" } });
  const selected = isRepositoryNativeCheckSelected(command, eslintArgs);
  for (const check of checks) {
    if (signal?.aborted) break;
    const executors = definitions.get(check.ruleId)?.executors ?? [];
    const executor = executors.find(({ integration, rule }) => integration === "repository-check" && rule === check.name) ??
      { provider: "monoatlas", integration: "repository-check", rule: check.name };
    const control = getRuleControl(config.tooling.rules, check.ruleId);
    const scope: WorkspaceRecord["scope"] & Parameters<typeof createExecutionRecord>[0]["scope"] = { kind: "repository", paths: [], coverage: "unknown", description: `Repository extension check ${check.name}.` };
    if (!selected) {
      record({ executor, ruleId: check.ruleId, status: "not-selected", scope,
        error: { kind: "command-selection", message: `Not selected for ${command}.` } });
      continue;
    }
    if (!control.enabled) {
      record({ executor, ruleId: check.ruleId, status: "disabled", scope });
      continue;
    }
    const selection = inventory ? { files: [...inventory.files.map(({ path }) => path), ...(inventory.assetFiles ?? [])], excluded: inventory.excluded, summary: inventory.selection } : undefined;
    const result = await runExtensionCheck(check, { root, ruleControls: config.tooling.rules, observations, selection });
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
        certainty: (definition?.certainty ?? "static-approximation") as ReturnType<typeof createDiagnostic>["certainty"],
        message: result.output,
        evidence: { check: check.name },
        fix: { available: false, automatic: false },
      }));
    }
    record({ executor, ruleId: check.ruleId, status: "completed", scope });
  }
  return { diagnostics, errors, execution };
}
