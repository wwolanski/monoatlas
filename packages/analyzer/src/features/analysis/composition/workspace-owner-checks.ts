import path from "node:path";

import { isOwnerNativeCheckSelected } from "#src/features/analysis/application/command-selection.js";
import type { ProviderContext, ProviderOutput } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { checkFileLines } from "#src/features/analysis/composition/operations/file-lines.js";
import { checkWorkspaceDependencies } from "#src/features/analysis/composition/workspace-dependencies.js";
import { checkWorkspaceExtensionRealization } from "#src/features/analysis/composition/workspace-extension-realization.js";
import { checkWorkspaceStyles } from "#src/features/analysis/composition/workspace-owner-styles.js";
import { checkWorkspaceUiStyles } from "#src/features/analysis/composition/workspace-owner-ui-styles.js";
import { checkWorkspaceStructure } from "#src/features/analysis/composition/workspace-structure.js";
import { checkWorkspaceTests } from "#src/features/analysis/composition/workspace-tests.js";
import { createExecutionRecord } from "#src/features/analysis/domain/execution-evidence.js";
import { FILE_LINES_RULE_ID } from "#src/features/analysis/domain/provider-rules.js";
import { resolveRepositoryOwner } from "#src/features/architecture/index.js";
import { getRuleControl, isRuleExcepted } from "#src/features/rules/controls.js";

function checkWorkspaceFileLines({ root, config, inventory, analysisScope }: ProviderContext): ProviderOutput {
  const output: ProviderOutput = { diagnostics: [], errors: [], execution: [] };
  const sources = Map.groupBy(inventory.files.filter((file) => !file.testOnly), (file) => file.workspaceId);
  const assets = new Map<string, string[]>();
  for (const file of inventory.assetFiles ?? []) {
    const owner = resolveRepositoryOwner(config.model, file).owner;
    if (!owner || !("workspaceId" in owner)) continue;
    if (!assets.has(owner.workspaceId)) assets.set(owner.workspaceId, []);
    assets.get(owner.workspaceId)!.push(file);
  }
  for (const workspace of [...config.model.applications, ...config.model.packages]) {
    if (!analysisScope.full && !analysisScope.selectedWorkspaceIds.includes(workspace.workspaceId)) continue;
    const rules = { ...config.tooling.rules, ...("rules" in workspace ? workspace.rules : {}) };
    const files = (sources.get(workspace.workspaceId) ?? []).map((file) => file.path);
    files.push(...assets.get(workspace.workspaceId) ?? []);
    let paths: string[] = [];
    const enabled = getRuleControl(rules, FILE_LINES_RULE_ID).enabled;
    if (enabled) output.diagnostics.push(...checkFileLines({
      root: path.resolve(root, workspace.root), repositoryRoot: root, files, ignores: config.tooling.ignores, ruleControls: rules,
      onEvidence: (observed) => { paths = observed; },
    }));
    const excepted = files.length > 0 && files.every((file) => isRuleExcepted(rules, FILE_LINES_RULE_ID, file));
    output.execution.push({ owner: workspace.owner, ...createExecutionRecord({
      executor: { provider: "monoatlas", integration: "native", rule: "file-lines" }, ruleId: FILE_LINES_RULE_ID,
      status: !enabled ? "disabled" : paths.length ? "completed" : excepted ? "excepted" : "unknown",
      scope: { kind: "paths", paths, coverage: paths.length ? "observed" : "unknown",
        description: `Measured code files in workspace ${workspace.workspaceId}, excluding test inventory and ignored paths.` },
    }) });
  }
  return output;
}

/** Run owner-scoped repository stages once on the same inventory and consumer graph. */
export function runWorkspaceOwnerChecks(input: ProviderContext): ProviderOutput {
  const output: ProviderOutput = { diagnostics: [], errors: [], execution: [], unknown: [] };
  const checks = isOwnerNativeCheckSelected(input.command, input.eslintArgs)
    ? [checkWorkspaceFileLines, checkWorkspaceTests, checkWorkspaceStructure, checkWorkspaceDependencies, checkWorkspaceStyles,
      checkWorkspaceUiStyles, checkWorkspaceExtensionRealization]
    : [checkWorkspaceUiStyles, checkWorkspaceExtensionRealization];
  for (const check of checks) {
    try {
      const result: ProviderOutput = check(input);
      output.diagnostics.push(...result.diagnostics);
      output.execution.push(...result.execution);
      output.errors.push(...result.errors);
      output.unknown?.push(...(result.unknown ?? []));
      if (result.styles) (output.styles ??= []).push(...result.styles);
      if (result.styleEvidence) (output.styleEvidence ??= []).push(...result.styleEvidence);
    } catch (error) {
      output.errors.push({ stage: check.name, code: "input-error", message: error instanceof Error ? error.message : String(error) });
    }
  }
  return output;
}
