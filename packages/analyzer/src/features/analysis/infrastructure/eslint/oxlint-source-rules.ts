import { createRequire } from "node:module";
import path from "node:path";

import { createExecutionRecord } from "#src/features/analysis/domain/execution-evidence.js";
import type { ExecutionRecord } from "#src/features/analysis/domain/execution-evidence.types.js";
import { sourceLintSelection } from "#src/features/analysis/domain/source-lint.js";
import type { SourceLintInput } from "#src/features/analysis/domain/source-lint.types.js";
import type { OxlintFileScope, OxlintLintRule } from "#src/features/analysis/infrastructure/eslint/oxlint-plan.types.js";
import type { createOxlintProjectLookup } from "#src/features/analysis/infrastructure/eslint/oxlint-tsconfig.js";
import { isSourceLintExecutor, lintElement } from "#src/features/architecture/contracts.js";
import type { RuleRegistry } from "#src/features/rules/index.js";

const require = createRequire(import.meta.url);
export const oxlintVersion = String((require("oxlint/package.json") as { version: string }).version);
type Lookup = ReturnType<typeof createOxlintProjectLookup>;

export function sourceRulePlan(root: string, input: SourceLintInput | undefined, project: string | null | undefined,
  lookup: Lookup, definitions: Map<string, RuleRegistry[string][string]>): {
    select: (file: string, blocked?: string) => OxlintLintRule[];
    evidence: (completed: ReadonlyMap<string, OxlintFileScope>) => ExecutionRecord[];
  } {
  const observations: { file: string; rule: string; id: string; applicationId: string; project?: string;
    status?: ExecutionRecord["status"]; description?: string }[] = [];
  const select = (file: string, blocked?: string) => {
    const filename = path.relative(root, file).split(path.sep).join("/");
    const rules: OxlintLintRule[] = [];
    if (!input) return rules;
    for (const index of input.byFile[filename] ?? []) {
      const application = input.applications[index];
      const definition = definitions.get(application.ruleId);
      const executor = definition?.executors.find(isSourceLintExecutor);
      if (!executor) throw new TypeError("Unknown source requirement " + application.ruleId);
      const { ruleId: id } = application;
      const config = { languageOptions: { parserOptions: { project } } };
      const typeAware = lintElement(executor) === "typedExpression";
      const resolved = typeAware || id === "IMPORT-003" ? lookup.explain(config, file, root, { typeAware }) : undefined;
      const selection = sourceLintSelection(application, filename, resolved);
      const item = { file, rule: executor.rule, id, applicationId: application.id,
        ...(resolved?.project ? { project: path.relative(root, resolved.project).split(path.sep).join("/") } : {}) };
      if (selection.status !== "selected") {
        observations.push({ ...item, ...selection });
      } else if (blocked) {
        observations.push({ ...item, status: "unknown", description: blocked });
      } else {
        observations.push(item);
        const { parameters } = application;
        const option = id === "TYPESCRIPT-009" ? "error-handling-correctness-only"
          : id === "QUALITY-010" || id === "QUALITY-012" ? parameters.max
            : Object.hasOwn(parameters, "max") ? parameters : undefined;
        const setting = option === undefined ? selection.severity : [selection.severity, option];
        rules.push({ id: executor.rule, target: executor.rule, setting, native: application, typeAware });
      }
    }
    return rules;
  };
  const evidence = (completed: ReadonlyMap<string, OxlintFileScope>) => {
    const grouped = new Map<string, ExecutionRecord>();
    for (const item of observations) {
      const { file, id, applicationId, project, rule } = item;
      const status = item.status ?? (completed.has(file) ? "completed" : "failed");
      const description = item.description ?? (status === "completed" ? "Completed on the listed files." : "Missing confirmation of execution.");
      const key = JSON.stringify([applicationId, project, status, description]);
      if (!grouped.has(key)) {
        const executor = { provider: "oxlint", integration: "native", rule, version: oxlintVersion, ...(project ? { project } : {}) };
        grouped.set(key, createExecutionRecord({ executor, ruleId: id, ruleApplicationId: applicationId, status,
          scope: { kind: "paths", coverage: status === "completed" ? "observed" : "unknown",
            description: `Oxlint ${oxlintVersion} ${rule}. ${description}` } }));
      }
      grouped.get(key)!.scope.paths.push(path.relative(root, file).split(path.sep).join("/"));
    }
    return [...grouped.values()].map(record => ({ ...record, scope: { ...record.scope, paths: record.scope.paths.sort() } }));
  };
  return { select, evidence };
}
