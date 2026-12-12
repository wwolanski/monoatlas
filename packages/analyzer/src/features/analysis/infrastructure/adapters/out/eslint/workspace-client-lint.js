import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { eslintSuppressionErrors, excludeSuppressedEslintEvidence } from "#src/features/analysis/infrastructure/adapters/out/eslint/result-integrity.js";
import { workspaceCustomizationEntry } from "#src/features/analysis/infrastructure/adapters/out/extensions/load-extension.js";

const WORKER = fileURLToPath(new URL("./workspace-client-lint-worker.js", import.meta.url));
const workerEnvironment = () => ({ ...process.env, MONOATLAS_RECORD_ESLINT_EVIDENCE: "1" });
// Bound the effective configs and compiler programs resident in a shared invocation.
const MAX_BATCH_REQUESTS = 8;
const MAX_BATCH_FILES = 1024;

function validatePayload(payload) {
  if (!Array.isArray(payload?.results) || !Array.isArray(payload.execution)) throw new TypeError("Invalid ESLint worker payload.");
  return { results: payload.results, diagnostics: payload.diagnostics ?? [], execution: payload.execution, errors: payload.errors ?? [] };
}

function readPayload(body) {
  try {
    return validatePayload(JSON.parse(body));
  } catch (error) {
    return failedResult(`Could not read ESLint results: ${error.message}`);
  }
}

const failedResult = (message) => ({ results: [], execution: [], errors: [message] });

function runChild({ root, config, files, timeoutMs, clientRuntime, packageRuntime, applicationId, packageId, typescriptProject,
  fix = false, eslintOnly = false }) {
  if (!files.length) return { results: [], execution: [], errors: [] };
  const result = spawnSync(process.execPath, [WORKER], {
    cwd: root,
    encoding: "utf8",
    input: JSON.stringify({ root, config, files, clientRuntime, packageRuntime, applicationId, packageId, typescriptProject,
      fix, eslintOnly, timeoutMs }),
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
    env: workerEnvironment(),
  });
  if (result.error) {
    const timedOut = result.error.code === "ETIMEDOUT";
    return { results: [], execution: [], errors: [timedOut ? `ESLint exceeded ${timeoutMs} ms.` : result.error.message] };
  }
  if (result.status !== 0) {
    return { results: [], execution: [], errors: [result.stderr?.trim() || `ESLint worker exited with status ${result.status}.`] };
  }
  return readPayload(result.stdout);
}

function lintResult(child, root) {
  const parserErrors = child.results.flatMap((file) => (file.messages ?? [])
    .filter((message) => message.fatal === true)
    .map((message) => `${file.filePath}${Number.isInteger(message.line) ? `:${message.line}${Number.isInteger(message.column) ? `:${message.column}` : ""}` : ""}: ${message.message}`));
  const errors = [...child.errors, ...parserErrors, ...eslintSuppressionErrors(child.results, root)];
  const results = parserErrors.length
    ? child.results.filter((file) => !(file.messages ?? []).some((message) => message.fatal === true))
    : child.results;
  const diagnostics = parserErrors.length ? [] : child.diagnostics ?? [];
  return { diagnostics, errors, execution: excludeSuppressedEslintEvidence(results, child.execution, root), paths: results
    .filter((file) => typeof file.filePath === "string")
    .map((file) => path.resolve(file.filePath)) };
}

/** Run one isolated request; also used to verify session/standalone parity. */
export function runWorkspaceClientLint({ clientRuntime = true, packageRuntime = null, ...input }) {
  return lintResult(runChild({ ...input, clientRuntime, packageRuntime }), input.root);
}

function startWorker(root) {
  const child = spawn(process.execPath, [WORKER], { cwd: root,
    env: workerEnvironment(), stdio: ["ignore", "ignore", "pipe", "ipc"], windowsHide: true });
  const state = { child, exited: false, stderr: "" };
  child.on("error", () => {});
  child.once("close", () => { state.exited = true; });
  child.stderr.on("data", (data) => { state.stderr = (state.stderr + data.toString()).slice(-32 * 1024); });
  return state;
}

async function stopWorker(state) {
  if (!state || state.exited) return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => state.child.kill("SIGKILL"), 100);
    state.child.once("close", () => { clearTimeout(timer); resolve(); });
    state.child.kill("SIGTERM");
  });
}

function* lintRequestBatches(requests) {
  let batch = [];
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
export function createWorkspaceClientLintSession({ root, config, timeoutMs = 120_000 }) {
  const snapshot = structuredClone(config);
  let worker;
  let queue = Promise.resolve();
  let closed = false;
  const canBatch = () => !fs.existsSync(workspaceCustomizationEntry(root));
  const durationFor = (value) => Number.isFinite(value) && value > 0 ? value : timeoutMs;
  const invoke = async (input, duration) => {
    if (!worker || worker.exited) {
      try { worker = startWorker(root); }
      catch (error) { return { error: error.message }; }
    }
    const state = worker;
    state.stderr = "";
    return new Promise((resolve) => {
      let finished = false;
      const finish = async (error, body, reusable) => {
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
      const onMessage = (message) => void finish(message?.error ?? (typeof message?.body === "string" ? null : "Invalid ESLint worker payload."), message?.body, message?.reusable);
      const onError = (error) => void finish(error.message);
      const onClose = (status, signal) => void finish([state.stderr.trim(),
        `ESLint worker exited with status ${signal ?? status}.`].filter(Boolean).join("\n"));
      const timer = setTimeout(() => void finish(`ESLint exceeded ${duration} ms.`), duration);
      state.child.once("message", onMessage);
      state.child.once("error", onError);
      state.child.once("close", onClose);
      try { state.child.send({ ...input, root, config: snapshot }, (error) => { if (error) void finish(error.message); }); }
      catch (error) { void finish(error.message); }
    });
  };
  const normalize = ({ clientRuntime = true, packageRuntime = null, ...input }) =>
    ({ ...input, clientRuntime, packageRuntime, timeoutMs: durationFor(input.timeoutMs) });
  const runSingle = async (request) => {
    if (!request.files.length) return lintResult({ results: [], execution: [], errors: [] }, root);
    const { error, body } = await invoke(request, request.timeoutMs);
    return lintResult(error ? failedResult(error) : readPayload(body), root);
  };
  const runBatch = async (requests) => {
    const results = [];
    for (const batch of lintRequestBatches(requests)) {
      if (batch.length > 1 && canBatch() && batch.every(({ files, fix, eslintOnly, timeoutMs }) =>
        files.length && !fix && !eslintOnly && timeoutMs === batch[0].timeoutMs)) {
        const { body } = await invoke({ requests: batch }, batch[0].timeoutMs);
        try {
          const parsed = JSON.parse(body);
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
  const enqueue = (run) => {
    const next = queue.then(run);
    queue = next.catch(() => {});
    return next;
  };
  return {
    canBatch,
    lint(input) {
      if (closed) return Promise.resolve(lintResult(failedResult("ESLint session is closed."), root));
      return enqueue(() => runSingle(normalize(input)));
    },
    lintBatch(inputs) {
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
