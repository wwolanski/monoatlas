import type { ProviderContext, ProviderOutput, WorkspaceRecord } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { createExecutionRecord } from "#src/features/analysis/domain/execution-evidence.js";
import { checkStyles } from "#src/features/analysis/infrastructure/checks/styles.js";
import { portableScopes, STYLE_RULE_IDS } from "#src/features/architecture/index.js";
import { getRuleControl } from "#src/features/rules/controls.js";
import { executorProducer } from "#src/features/rules/index.js";

const executor = { provider: "monoatlas", integration: "native", rule: "style-policy" };
const STYLE_RULES = STYLE_RULE_IDS.filter((ruleId) => executorProducer(ruleId, executor, "package") === "repository");

function packageOwner(pkg: ProviderContext["config"]["model"]["packages"][number]) {
  return pkg.owner?.kind === "package" ? pkg.owner : { kind: "package" as const, packageId: pkg.id, workspaceId: pkg.workspaceId };
}

/** Execute portable package stylesheet rules within each declared UI owner. */
export function checkWorkspaceStyles(input: ProviderContext): ProviderOutput {
  const output: ProviderOutput = { diagnostics: [], errors: [], execution: [] };
  for (const pkg of input.config.model.packages) {
    if (!input.analysisScope.full && !input.analysisScope.selectedWorkspaceIds.includes(pkg.workspaceId)) continue;
    if (!pkg.policy.enabled) continue;
    const scopes = portableScopes({ pkg }).filter((scope) => scope.portable?.extensions.ui && scope.reference);
    if (!scopes.length) continue;

    const rules = input.config.tooling.rules;
    const observations = new Map<string, { paths: string[]; coverage: string }>();
    output.diagnostics.push(...checkStyles({ root: input.root, portableScopes: scopes, rules, ignores: input.config.tooling.ignores,
      respectGitignore: input.config.tooling.respectGitignore, selection: input.inventory.repositorySelection }, {
      onEvidence: (record) => { observations.set(record.ruleId, record); },
    }));
    const owner = packageOwner(pkg);
    for (const ruleId of STYLE_RULES) {
      const control = getRuleControl(rules, ruleId);
      const observation = observations.get(ruleId);
      const paths = observation?.paths ?? [];
      const record: WorkspaceRecord = {
        owner: structuredClone(owner),
        ...createExecutionRecord({
          executor, ruleId,
          status: !control.enabled ? "disabled" : observation?.coverage === "observed" ? "completed" : "unknown",
          scope: { kind: "paths", paths, coverage: observation?.coverage === "observed" ? "observed" : "unknown",
            description: `Checked stylesheet ownership and local CSS rules in the declared UI scope of package ${pkg.id}.` },
        }),
      };
      output.execution.push(record);
    }
  }
  return output;
}
