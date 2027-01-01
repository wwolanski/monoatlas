import { createRequire } from "node:module";

import type { ProviderReply, ProviderTask } from "#src/features/analysis/application/ports/out/types/provider-launch-port.js";
import type { PreparedProviders, Stage, WorkspaceOperations, WorkspaceReply } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import type { WorkOptions } from "#src/features/analysis/application/work-attempt.types.js";
import { explainAnalysisEvidence } from "#src/features/analysis/composition/analysis-evidence.js";
import type { WorkspaceRuntime } from "#src/features/analysis/composition/analysis.types.js";
import { planIncrementalInputs } from "#src/features/analysis/composition/incremental-inputs.js";
import { runCachedProviders } from "#src/features/analysis/composition/provider-cache.js";
import type { CachedOutput, ScheduledTask } from "#src/features/analysis/composition/provider-cache.types.js";
import { matchesProviderObservations } from "#src/features/analysis/composition/provider-observations.js";
import { scheduleProviderWork } from "#src/features/analysis/composition/workflow-state/work-scheduler.js";
import type { workspaceCache } from "#src/features/analysis/composition/workspace-cache.js";
import { localHandle, runProvider } from "#src/features/analysis/composition/workspace-provider-dispatch.js";
import { buildProviderWorkPlan, partitionProviders } from "#src/features/analysis/composition/workspace-provider-plan.js";
import type { EvidencePlan } from "#src/features/analysis/domain/evidence-plan.types.js";
import { matchesExpectedRecords, reduceAnalysisEvidence } from "#src/features/analysis/domain/evidence-reduction.js";
import type { AnalysisRunRecord } from "#src/features/analysis/domain/explain-run.types.js";
import { admittedWorkerCount, executionSettings } from "#src/features/analysis/domain/provider-capacity.js";
import { startWorker } from "#src/features/analysis/infrastructure/adapters/out/repository/provider-pool-adapter.js";
import type { checkResources } from "#src/features/analysis/infrastructure/repository/check-resources.js";

const workerURL = createRequire(import.meta.url).resolve("#src/features/analysis/composition/workspace-provider-worker.js");
type Resources = ReturnType<typeof checkResources>["resources"] & { capacity?: number };
type AnalysisCache = ReturnType<typeof workspaceCache>["cache"];
type Preparation = Parameters<NonNullable<WorkspaceOperations["prepareProviders"]>>[0];
type Response = ProviderReply & { performance?: Stage };

function expectedRecordsMatch(plan: EvidencePlan, task: ScheduledTask, output: CachedOutput) {
  if (!task.workId) return false;
  // Sparse producers commit their exact scopes. Project replies and providers
  // without a scope manifest must establish every planned subject directly.
  if (output.observation !== undefined) return matchesProviderObservations(task, output);
  let records = output?.execution ?? output?.records ?? (output?.record ? [output.record] : []);
  if (task.id === "typecheck-project") {
    const record = output?.record;
    if (!record || record.executor?.provider !== "typescript" ||
        record.ruleId !== undefined && record.ruleId !== "TYPECHECK-001") return false;
    records = [{ ...record, ruleId: "TYPECHECK-001" }];
  }
  return matchesExpectedRecords(plan, task.workId, records);
}

export function prepareProviders(input: Preparation, cache: AnalysisCache, resources: Resources | undefined, runtime: WorkspaceRuntime): PreparedProviders {
  const { execution, tasks, identity, inputUnchanged, context } = input;
  const settings = executionSettings(execution);
  const { queue, collect, projectRecords } = partitionProviders(tasks, execution, resources);
  const capacity = admittedWorkerCount(settings);
  let refresh: ReturnType<typeof planIncrementalInputs>;
  if (cache) {
    try { refresh = planIncrementalInputs(cache, input, context, queue, capacity > 1); }
    catch {
      // Failed compiler observations must fall back to regular provider execution.
      for (const task of queue) { delete task.cacheInput; delete task.context.consumerProjectsIndex; delete task.context.previousLint; delete task.lintSnapshot; }
      cache.stats.bypassed.incremental = "unavailable-project-inputs";
    }
  }
  const { work, jobs, plan, planDigest, toolchainDigest } = buildProviderWorkPlan(input, queue, projectRecords, runtime.isolated);
  const { emit, runId, signal, supervisor, deadlineMs } = runtime;
  emit({ type: "PLAN_READY", planDigest, toolchainDigest, workCount: work.length,
    bindingCount: plan.bindings.length, budgets: settings });
  const eventIds: NonNullable<AnalysisRunRecord["eventIds"]> = { bindingIds: {}, evidenceIds: {}, assessments: {} };
  if (runtime.observed) {
    for (const event of explainAnalysisEvidence(plan)) {
      const id = emit(event);
      if (id && event.bindingIds?.length) eventIds.bindingIds[event.bindingIds[0]] = id;
    }
  }
  const provenance = new Map();
  const attempts: AnalysisRunRecord["attempts"][number][] = [];
  let leaseNumber = 0;
  const schedule = async (pending: ProviderTask[], launch: WorkOptions["launch"], slots: number) => {
    const results = await scheduleProviderWork({ tasks: pending, launch, capacity: slots, timeoutMs: settings.timeoutMs,
      signal, runId, deadlineMs, emit: event => emit(event) ?? "", inputUnchanged: () => inputUnchanged() && (!cache || cache.freshness() === "current"),
      nextLease: () => `L${++leaseNumber}` });
    for (const reply of results) {
      attempts.push({ workId: reply.workId, disposition: reply.disposition, attempts: reply.attempts,
        ...(reply.cacheHit && { producerId: reply.cacheHit.producerId }) });
      if (reply.cleanupError) runtime.cleanupFailures.push(reply.cleanupError);
      if (!reply.error) provenance.set(reply.workId, reply.cacheHit ?? { attempt: reply.attempts.length });
    }
    return results;
  };
  return {
    async execute(repository, extensions) {
      const collector: typeof runProvider = async (id, { signal }) => {
        await (id === "repository" ? repository() : extensions(signal));
        return {};
      };
      const collected = await schedule(work.slice(0, 2), (lease) => localHandle(lease, collector), 1);
      const failures = collected.filter(({ error }) => error);
      if (runtime.cleanupFailures.length) return failures as WorkspaceReply[];
      let scheduled = 0;
      const batch = (tasks: ScheduledTask[], slots: number, validated?: Promise<boolean>) => runCachedProviders({
        tasks, cache, identity, context,
        validateExpectedRecords: (task, output) => expectedRecordsMatch(plan, task, output),
        run: async (dispatch) => {
          const pending = dispatch.filter((task) => !task.cached);
          scheduled += pending.length;
          if (resources) Object.assign(resources, { capacity, tasks: queue.length, scheduled });
          if (identity) for (const { workId, bindingIds } of pending) emit({ type: "CACHE_MISS", workId, bindingIds });
          const replies = await schedule(dispatch, (lease) => runtime.isolated || execution !== undefined
            ? startWorker({ ...lease, settings, workerURL, supervisor }) : localHandle(lease, runProvider), slots);
          // The provisional keys used the previous compiler file lists. If
          // membership changed, never publish new results under those keys.
          if (validated && !await validated) for (const task of tasks) task.skipWrite = true;
          return replies;
        } });
      let responses: ProviderReply[];
      if (refresh) {
        const validated = refresh().catch(() => {
          if (cache) cache.stats.bypassed.incremental = "unavailable-project-inputs";
          for (const task of queue) if (task.context.toolPart === "packages") {
            delete task.cacheInput;
            delete task.context.consumerProjectsIndex;
          }
          return false;
        });
        const packages = queue.filter((task) => task.context.toolPart === "packages");
        const other = queue.filter((task) => task.context.toolPart !== "packages");
        const first = await batch(other, capacity - 1, validated);
        await validated;
        const second = await batch(packages, capacity);
        const results = new Map([...first, ...second].map((reply) => [reply.workId, reply]));
        responses = queue.map((task) => results.get(task.workId)!);
      } else responses = await batch(queue, capacity);
      return [...failures, ...collect(responses as Response[])] as WorkspaceReply[];
    },
    record(report, rawDiagnostics) {
      // The public report is already complete. Only observers consume the per-binding reduction.
      if (!runtime.observed && !runtime.record) return;
      const dispositions = new Map(attempts.map(({ workId, disposition }) => [workId, disposition]));
      const record = reduceAnalysisEvidence(plan, report, provenance, rawDiagnostics, dispositions);
      if (runtime.observed) {
        for (const event of explainAnalysisEvidence(plan, record)) {
          const eventId = emit(event);
          if (!eventId) continue;
          if (event.type === "EVIDENCE_COMMITTED" && event.evidenceIds?.length) eventIds.evidenceIds[event.evidenceIds[0]] = eventId;
          else if (event.bindingIds?.length) eventIds.assessments[event.bindingIds[0]] = eventId;
        }
      }
      runtime.record?.({ ...record, runId, jobs, attempts, planDigest, eventIds });
    },
  };
}
