import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import type { ExecutionRecord } from "#src/features/analysis/domain/execution-evidence.types.js";
import type { lintDiagnostics } from "#src/features/analysis/infrastructure/eslint/lint-diagnostics.js";
import type { FileResult } from "#src/features/analysis/infrastructure/eslint/lint-diagnostics.types.js";
import { eslintSuppressionErrors, excludeSuppressedEslintEvidence } from "#src/features/analysis/infrastructure/eslint/result-integrity.js";
import type { LintRequest } from "#src/features/analysis/infrastructure/eslint/workspace-client-lint.types.js";
import { workspaceCustomizationEntry } from "#src/features/analysis/infrastructure/extensions/load-extension.js";
import type { SemanticPortTypes } from "#src/features/repository/typescript.js";
interface SessionOptions {
  root: string;
  config: object;
  semanticPortTypes?: SemanticPortTypes;
  uiPolicyApplications?: {
    ruleId: string;
    target: { owner: string; paths: readonly string[]; excludedPaths?: readonly string[] };
    parameters: unknown;
    controls: { enabled: boolean; severity: string | null; exceptions?: readonly string[] };
  }[];
  timeoutMs?: number;
}
interface ChildResult {
  results: FileResult[];
  diagnostics?: ReturnType<typeof lintDiagnostics>;
  execution: ExecutionRecord[];
  errors: string[];
}
type Worker = ReturnType<typeof startWorker>;
type Response = { error?: string | null; body?: string; reusable?: boolean };
const WORKER = createRequire(import.meta.url).resolve("#src/features/analysis/infrastructure/eslint/workspace-client-lint-worker.js");
const workerEnvironment = () => ({ ...process.env, MONOATLAS_RECORD_ESLINT_EVIDENCE: "1" });
// Bound the effective configs and compiler programs resident in a shared invocation.
const MAX_BATCH_REQUESTS = 8;
const MAX_BATCH_FILES = 1024;

function validatePayload(value: unknown): ChildResult {
  const payload = value as ChildResult;
  if (!Array.isArray(payload?.results) || !Array.isArray(payload.execution)) throw new TypeError("Invalid ESLint worker payload.");
  return { results: payload.results, diagnostics: payload.diagnostics ?? [], execution: payload.execution, errors: payload.errors ?? [] };
}

function readPayload(body: string) {
  try {
    return validatePayload(JSON.parse(body ?? ""));
  } catch (error) {
    return failedResult(`Could not read ESLint results: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const failedResult = (message: string): ChildResult => ({ results: [], execution: [], errors: [message] });

function workerFailure(message: string, request: LintRequest): string {
  if (!/heap out of memory|allocation failed|ERR_WORKER_OUT_OF_MEMORY/i.test(message)) return message;
  const stage = request.fix ? "eslint-fix" : "eslint";
  const owner = request.applicationId ? `application:${request.applicationId}` : request.packageId ? `package:${request.packageId}` : "unknown owner";
  const limits = [...(process.env.NODE_OPTIONS ?? "").matchAll(/(?:^|\s)--max-old-space-size(?:=|\s+)(\d+)(?=\s|$)/g)];
  const limit = limits.at(-1)?.[1];
  return `${stage} for ${owner}: ESLint worker ran out of JavaScript heap${limit ? ` (configured old-space limit: ${limit} MiB)` : " (heap limit unknown)"}. Coverage is incomplete.\n${message}`;
}

function runChild({ root, config, semanticPortTypes, uiPolicyApplications, sourceLint, syntaxOnly, files, timeoutMs, clientRuntime, packageRuntime, applicationId, packageId, typescriptProject,
  fix = false, eslintOnly = false }: LintRequest & SessionOptions): ChildResult {
  if (!files.length) return { results: [], execution: [], errors: [] };
  const result = spawnSync(process.execPath, [WORKER], {
    cwd: root,
    encoding: "utf8",
    input: JSON.stringify({ root, config, semanticPortTypes, uiPolicyApplications, sourceLint, syntaxOnly, files, clientRuntime, packageRuntime, applicationId, packageId, typescriptProject,
      fix, eslintOnly, timeoutMs }),
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
    env: workerEnvironment(),
  });
  if (result.error) {
    const timedOut = "code" in result.error && result.error.code === "ETIMEDOUT";
    return { results: [], execution: [], errors: [timedOut ? `ESLint exceeded ${timeoutMs} ms.` : result.error.message] };
  }
  if (result.status !== 0) {
    return failedResult(workerFailure(result.stderr?.trim() || `ESLint worker exited with status ${result.status}.`, { files, applicationId, packageId, fix }));
  }
  return readPayload(result.stdout);
}

function lintResult(child: ChildResult, root: string) {
  const parserErrors = child.results.flatMap((file) => (file.messages ?? [])
    .filter((message) => message.fatal === true)
    .map((message) => `${file.filePath}${Number.isInteger(message.line) ? `:${message.line}${Number.isInteger(message.column) ? `:${message.column}` : ""}` : ""}: ${message.message}`));
  const errors = [...child.errors, ...parserErrors, ...eslintSuppressionErrors(child.results, root)];
  const results = parserErrors.length
    ? child.results.filter((file) => !(file.messages ?? []).some((message) => message.fatal === true))
    : child.results;
  const paths = results
    .filter((file) => typeof file.filePath === "string")
    .map((file) => path.resolve(root, file.filePath));
  // A syntax error invalidates findings for that file only. Keep the results
  // already observed on its siblings in the same project.
  const parsed = parserErrors.length ? new Set(paths) : null;
  const diagnostics = (child.diagnostics ?? []).filter(({ location }) =>
    !parsed || location?.file && parsed.has(path.resolve(root, location.file)));
  return { diagnostics, errors, execution: excludeSuppressedEslintEvidence(results, child.execution, root), paths };
}

/** Run one isolated request; also used to verify session/standalone parity. */
export function runWorkspaceClientLint({ clientRuntime = true, packageRuntime = null, ...input }: LintRequest & SessionOptions): ReturnType<typeof lintResult> {
  return lintResult(runChild({ ...input, clientRuntime, packageRuntime }), input.root);
}

function startWorker(root: string) {
  const child = spawn(process.execPath, [WORKER], { cwd: root,
    env: workerEnvironment(), stdio: ["ignore", "ignore", "pipe", "ipc"], windowsHide: true });
  const state = { child, exited: false, stderr: "" };
  child.on("error", () => {});
  child.once("close", () => { state.exited = true; });
  child.stderr?.on("data", (data: Buffer) => { state.stderr = (state.stderr + data.toString()).slice(-32 * 1024); });
  return state;
}

async function stopWorker(state?: Worker | null) {
  if (!state || state.exited) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => state.child.kill("SIGKILL"), 100);
    state.child.once("close", () => { clearTimeout(timer); resolve(); });
    state.child.kill("SIGTERM");
  });
}

function* lintRequestBatches(requests: LintRequest[]) {
  let batch: LintRequest[] = [];
  let files = 0;
  for (const request of requests) {
    if (batch.length && (batch.length >= MAX_BATCH_REQUESTS || files + request.files.length > MAX_BATCH_FILES)) {
      yield batch;
      batch = [];
      files = 0;
    }
    batch.push(request);
    files += request.files.length;
  }
  if (batch.length) yield batch;
}

/** Reuse tooling for one provider run; each request retains its own timeout and owner config. */
export function createWorkspaceClientLintSession({ root, config, semanticPortTypes, uiPolicyApplications = [], timeoutMs = 120_000 }: SessionOptions): {
  canBatch(): boolean;
  lint(input: LintRequest): Promise<ReturnType<typeof lintResult>>;
  lintBatch(inputs: LintRequest[]): Promise<ReturnType<typeof lintResult>[]>;
  close(): Promise<void>;
} {
  const snapshot = structuredClone(config);
  let worker: Worker | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  let closed = false;
  const canBatch = () => !fs.existsSync(workspaceCustomizationEntry(root));
  const durationFor = (value?: number) => typeof value === "number" && Number.isFinite(value) && value > 0 ? value : timeoutMs;
  const invoke = async (input: LintRequest | { requests: LintRequest[] }, duration = timeoutMs): Promise<Response> => {
    if (!worker || worker.exited) {
      try { worker = startWorker(root); }
      catch (error) { return { error: error instanceof Error ? error.message : String(error) }; }
    }
    const state = worker;
    state.stderr = "";
    return new Promise((resolve) => {
      let finished = false;
      const finish = async (error: string | null, body?: string, reusable?: boolean) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        state.child.removeListener("message", onMessage);
        state.child.removeListener("error", onError);
        state.child.removeListener("close", onClose);
        if (error || reusable === false) {
          worker = null;
          await stopWorker(state);
        }
        resolve({ error, body });
      };
      const onMessage = (message: Response) => void finish(message?.error ?? (typeof message?.body === "string" ? null : "Invalid ESLint worker payload."), message?.body, message?.reusable);
      const onError = (error: Error) => void finish(error.message);
      const onClose = (status: number | null, signal: string | null) => void finish([state.stderr.trim(),
        `ESLint worker exited with status ${signal ?? status}.`].filter(Boolean).join("\n"));
      const timer = setTimeout(() => void finish(`ESLint exceeded ${duration} ms.`), duration);
      state.child.once("message", onMessage);
      state.child.once("error", onError);
      state.child.once("close", onClose);
      try { state.child.send({ ...input, root, config: snapshot, semanticPortTypes, uiPolicyApplications }, (error) => { if (error) void finish(error.message); }); }
      catch (error) { void finish(error instanceof Error ? error.message : String(error)); }
    });
  };
  const normalize = ({ clientRuntime = true, packageRuntime = null, ...input }: LintRequest) =>
    ({ ...input, clientRuntime, packageRuntime, timeoutMs: durationFor(input.timeoutMs) });
  const runSingle = async (request: LintRequest) => {
    if (!request.files.length) return lintResult({ results: [], execution: [], errors: [] }, root);
    const { error, body } = await invoke(request, request.timeoutMs);
    return lintResult(error ? failedResult(workerFailure(error, request)) : readPayload(body ?? ""), root);
  };
  const runBatch = async (requests: LintRequest[]) => {
    const results = [];
    for (const batch of lintRequestBatches(requests)) {
      if (batch.length > 1 && canBatch() && batch.every(({ files, fix, eslintOnly, timeoutMs }) =>
        files.length && !fix && !eslintOnly && timeoutMs === batch[0].timeoutMs)) {
        const { body } = await invoke({ requests: batch }, batch[0].timeoutMs);
        try {
          const parsed: unknown = JSON.parse(body ?? "");
          if (Array.isArray(parsed) && parsed.length === batch.length) {
            results.push(...parsed.map((result) => lintResult(validatePayload(result), root)));
            continue;
          }
        } catch { /* Replay isolated requests on failure or an invalid shared result. */ }
      }
      for (const request of batch) results.push(await runSingle(request));
    }
    return results;
  };
  const enqueue = <T>(run: () => Promise<T>) => {
    const next = queue.then(run);
    queue = next.catch(() => {});
    return next;
  };
  return {
    canBatch,
    lint(input: LintRequest) {
      if (closed) return Promise.resolve(lintResult(failedResult("ESLint session is closed."), root));
      return enqueue(() => runSingle(normalize(input)));
    },
    lintBatch(inputs: LintRequest[]) {
      if (closed) return Promise.resolve(inputs.map(() => lintResult(failedResult("ESLint session is closed."), root)));
      return enqueue(() => runBatch(inputs.map(normalize)));
    },
    async close() {
      closed = true;
      await queue;
      await stopWorker(worker);
      worker = null;
    },
  };
}
