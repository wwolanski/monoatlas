import type { Executor } from "#src/features/analysis/domain/evidence-plan.types.js";
import { createExecutionRecord } from "#src/features/analysis/domain/execution-evidence.js";
import type { ExecutionRecord } from "#src/features/analysis/domain/execution-evidence.types.js";
import type { ResolvedRepositoryApplication } from "#src/features/architecture/index.js";

type CheckExecutor = Executor & { ruleId?: string };
interface RecordInput {
  executor: CheckExecutor; ruleId?: string; ruleApplicationId?: string; application: ResolvedRepositoryApplication; status: ExecutionRecord["status"];
  paths?: string[]; coverage?: string; description: string; error?: string;
}

export function recordClientExecution({ executor, ruleId, ruleApplicationId, application, status, paths = [], coverage = "unknown", description, error }: RecordInput): ReturnType<typeof createExecutionRecord> & { owner: ResolvedRepositoryApplication["owner"] } {
  return {
    ...createExecutionRecord({ executor, ruleId, ruleApplicationId, status,
      scope: { kind: "paths", paths, coverage: coverage === "observed" ? coverage : "unknown", description }, ...(error ? { error } : {}) }),
    owner: structuredClone(application.owner),
  };
}
