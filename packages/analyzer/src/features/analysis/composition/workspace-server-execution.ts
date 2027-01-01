import type { Executor, Owner } from "#src/features/analysis/domain/evidence-plan.types.js";
import { createExecutionRecord } from "#src/features/analysis/domain/execution-evidence.js";
import type { ExecutionRecord } from "#src/features/analysis/domain/execution-evidence.types.js";
interface RecordInput {
  ruleId: string; ruleApplicationId?: string; owner: Owner; status: ExecutionRecord["status"];
  paths: readonly string[]; description: string; error?: string; executor?: Executor;
}
export function recordServerExecution({ ruleId, ruleApplicationId, owner, status, paths, description, error, executor = { provider: "monoatlas", integration: "native", rule: "server-architecture" } }: RecordInput): ExecutionRecord & { owner: Owner } {
  return { ...createExecutionRecord({
    executor,
    ruleId, status,
    scope: { kind: "paths", paths, coverage: status === "completed" ? "observed" : "unknown", description },
    ...(error ? { error: { message: error } } : {}),
  }), owner, ...(ruleApplicationId ? { ruleApplicationId } : {}) };
}
