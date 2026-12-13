import { configurationFailure, loadRepository } from "#src/features/analysis/application/analyze-repository.js";
import type { ConfigurationFailure } from "#src/features/analysis/application/analyze-repository.js";
import type { WorkspaceContext, WorkspacePlan } from "#src/features/analysis/application/ports/out/workspace-operations-port.js";
import { createRunEmitter } from "#src/features/analysis/composition/run-emitter.js";
import { runAnalysisLifecycle } from "#src/features/analysis/composition/workflow-state/run-runtime.js";
import { prepareRepositoryWorkspace } from "#src/features/analysis/composition/workspace-analysis.js";
import type { AnalysisRunRecord } from "#src/features/analysis/domain/explain-run.js";
import type { AnalysisOptions, AnalysisReport } from "#src/features/analysis/domain/run-options.js";
import type { RunObservation } from "#src/features/analysis/domain/run-types.js";
import { validateTypeScriptAdapter } from "#src/features/analysis/infrastructure/adapters/out/typescript/typescript-validation-adapter.js";
import { loadWorkspaceCustomization } from "#src/features/analysis/infrastructure/extensions/load-extension.js";
import { loadConfig } from "#src/features/configuration/node.js";
import { resolveRepositoryRoot } from "#src/features/repository/index.js";
import { createResolverContext } from "#src/features/repository/resolver.js";

export interface WorkspaceRuntime {
  runId: string;
  signal: AbortSignal;
  deadlineMs?: number;
  supervisor: AnalysisOptions["supervisor"];
  observed: boolean;
  isolated: boolean;
  emit: (event: RunObservation) => string | undefined;
  record(record: AnalysisRunRecord): void;
  cleanupFailures: { code: string; message: string }[];
  close?: () => void;
}

function observeRecord(listener: AnalysisOptions["onRunRecord"], value: AnalysisRunRecord): void {
  try { Promise.resolve(listener?.(structuredClone(value))).catch(() => {}); }
  catch { /* Observers cannot interrupt analysis or cleanup. */ }
}

function observeCommit(listener: AnalysisOptions["onCommitStarted"]): void {
  try { void Promise.resolve(listener?.()).catch(() => {}); }
  catch { /* Observers cannot interrupt analysis or cleanup. */ }
}

function failureCode(error: unknown, fallback: string): string {
  if (typeof error !== "object" || error === null || !("code" in error)) return fallback;
  return typeof error.code === "string" ? error.code : fallback;
}

function failureMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && "message" in error && typeof error.message === "string") return error.message;
  return String(error);
}

/** Node composition; imported lazily by the public async entrypoint. */
export async function analyzeRepository(options: AnalysisOptions = {}): Promise<AnalysisReport> {
  const { root = process.cwd(), command = "check", budgetMs, signal } = options;
  if (!["check", "lint", "repo", "typecheck", "dead-code"].includes(command)) {
    throw new TypeError(`Unknown analysis command: ${command}`);
  }
  if (budgetMs !== undefined && (!Number.isSafeInteger(budgetMs) || budgetMs <= 0 || budgetMs > 2147483647)) {
    throw new RangeError("Analysis budgetMs must be a positive integer no greater than 2147483647.");
  }
  const fixes = command === "lint" && options.eslintArgs?.includes("--fix");
  const emitter = createRunEmitter(fixes ? {} : options);
  const controller = new AbortController();
  const now = () => performance.now();
  const deadlineMs = budgetMs === undefined ? undefined : now() + budgetMs;
  const observed = !fixes && Boolean(options.onRunEvent);
  const runtime: WorkspaceRuntime = {
    runId: emitter.runId, signal: controller.signal, deadlineMs, supervisor: options.supervisor, observed,
    isolated: Boolean(signal || deadlineMs !== undefined || options.supervisor),
    emit: (event) => observed ? emitter.emit(event) : undefined,
    record: (record) => { if (!fixes && options.onRunRecord) observeRecord(options.onRunRecord, record); },
    cleanupFailures: [],
  };
  let context: WorkspaceContext | undefined;
  let workspace: WorkspacePlan | undefined;
  let executionFinished = false;
  let report: AnalysisReport | undefined;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    runtime.close?.();
  };
  const failed = (code: string, errors: readonly unknown[] = []): ConfigurationFailure => configurationFailure({ root: context?.root ?? root, command,
    issues: [{ stage: "workspace-execution", code, message: code === "PROVIDER_CANCELLED"
      ? fixes ? "Autofix was interrupted. Earlier writes may have changed files." : "Analysis was cancelled before it completed."
      : "Analysis could not be completed." },
    ...errors.map((error) => ({ stage: "workspace-execution", code: failureCode(error, code), message: failureMessage(error) }))] });
  emitter.emit({ type: "RUN_OPENED", command });
  try {
    const terminal = await runAnalysisLifecycle({
      signal, deadlineMs, now,
      abort: () => controller.abort(),
      cancelObservation(accepted, deadline) {
        // An observer may request cancellation. Keep its notifications outside the current callback.
        queueMicrotask(() => {
          runtime.emit({ type: "CANCEL_REQUESTED", initiator: deadline ? "deadline" : "signal",
            reason: deadline ? "PROVIDER_TIMEOUT" : "CANCELLED" });
          runtime.emit(accepted ? { type: "CANCEL_ACCEPTED", reason: "CANCELLED" }
            : { type: "CANCEL_REJECTED", reason: "COMMIT_STARTED" });
        });
      },
      async load() {
        const input = await loadRepository({ createResolverContext, resolveRepositoryRoot, loadConfig,
          loadWorkspaceCustomization, validateTypeScript: validateTypeScriptAdapter },
        { ...options, root, command, signal: controller.signal });
        if (input.apiVersion) { report = input; return false; }
        context = input;
        return true;
      },
      async plan() {
        const loadedContext = context;
        if (!loadedContext) throw new TypeError("Workspace planning was requested before repository loading completed.");
        const prepared = await prepareRepositoryWorkspace(loadedContext, options.onCheckResources, runtime);
        if (!prepared.execute) { report = prepared; return false; }
        workspace = prepared;
        return true;
      },
      async execute() {
        const activeWorkspace = workspace;
        if (!activeWorkspace) throw new TypeError("Analysis execution was requested before workspace planning completed.");
        await activeWorkspace.execute();
        executionFinished = true;
        if (runtime.cleanupFailures.length) {
          throw Object.assign(new Error("Provider cleanup was not confirmed."), { name: "CleanupError" });
        }
      },
      commit(cancelled, errors) {
        observeCommit(options.onCommitStarted);
        if (workspace && executionFinished) report = workspace.finalize();
        if (!report || cancelled && !workspace) report = failed(cancelled ? "PROVIDER_CANCELLED" : "EXECUTION_FAILED", errors);
        close();
        return Promise.resolve();
      },
    });
    if (terminal.reason === "COMMIT_FAILED" || terminal.reason === "CLEANUP_FAILED" && !executionFinished) {
      report = failed(terminal.reason, [...terminal.failures, ...runtime.cleanupFailures]);
    }
    const completedReport = report;
    if (!completedReport) throw new TypeError("Analysis lifecycle completed without an analysis report.");
    await emitter.finish(completedReport, terminal.outcome, terminal.reason);
    return completedReport;
  } finally { close(); }
}
