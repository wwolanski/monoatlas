import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { eslintSuppressionErrors, excludeSuppressedEslintEvidence } from "#src/infrastructure/eslint/result-integrity.js";

const WORKER = fileURLToPath(new URL("./workspace-client-lint-worker.js", import.meta.url));
const workerEnvironment = () => ({ ...process.env, REPOATLAS_RECORD_ESLINT_EVIDENCE: "1" });

function readPayload(body) {
  try {
    const payload = JSON.parse(body);
    if (!Array.isArray(payload.results) || !Array.isArray(payload.execution)) throw new TypeError("Invalid ESLint worker payload.");
    return { results: payload.results, diagnostics: payload.diagnostics ?? [], execution: payload.execution, errors: payload.errors ?? [] };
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

/** Reuse tooling for one provider run; each request retains its own timeout and owner config. */
export function createWorkspaceClientLintSession({ root, config, timeoutMs = 120_000 }) {
  const snapshot = structuredClone(config);
  let worker;
  let queue = Promise.resolve();
  let closed = false;
  const invoke = async (input) => {
    if (!input.files.length) return lintResult({ results: [], execution: [], errors: [] }, root);
    if (!worker || worker.exited) {
      try { worker = startWorker(root); }
      catch (error) { return lintResult(failedResult(error.message), root); }
    }
    const state = worker;
    state.stderr = "";
    const duration = Number.isFinite(input.timeoutMs) && input.timeoutMs > 0 ? input.timeoutMs : timeoutMs;
    const child = await new Promise((resolve) => {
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
        resolve(error ? failedResult(error) : readPayload(body));
      };
      const onMessage = (message) => void finish(message?.error ?? (typeof message?.body === "string" ? null : "Invalid ESLint worker payload."), message?.body, message?.reusable);
      const onError = (error) => void finish(error.message);
      const onClose = (status, signal) => void finish([state.stderr.trim(),
        `ESLint worker exited with status ${signal ?? status}.`].filter(Boolean).join("\n"));
      const timer = setTimeout(() => void finish(`ESLint exceeded ${duration} ms.`), duration);
      state.child.once("message", onMessage);
      state.child.once("error", onError);
      state.child.once("close", onClose);
      try { state.child.send({ ...input, timeoutMs: duration, root, config: snapshot }, (error) => { if (error) void finish(error.message); }); }
      catch (error) { void finish(error.message); }
    });
    return lintResult(child, root);
  };
  return {
    lint({ clientRuntime = true, packageRuntime = null, ...input }) {
      if (closed) return Promise.resolve(lintResult(failedResult("ESLint session is closed."), root));
      const next = queue.then(() => invoke({ ...input, clientRuntime, packageRuntime }));
      queue = next.catch(() => {});
      return next;
    },
    async close() {
      closed = true;
      await queue;
      await stopWorker(worker);
      worker = null;
    },
  };
}
