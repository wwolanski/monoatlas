import { spawn } from "node:child_process";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import fs from "node:fs/promises";
import os from "node:os";

const MAX_OUTPUT = 8 * 1024 * 1024;
const TERM_GRACE_MS = 200;
const TASKKILL_TIMEOUT_MS = 5_000;

export function resolvePackage(root, name) {
  const require = createRequire(path.join(path.resolve(root), "package.json"));
  let manifest;
  try {
    manifest = require.resolve(`${name}/package.json`);
  } catch {
    const entry = require.resolve(name);
    let directory = path.dirname(entry);
    while (directory !== path.dirname(directory)) {
      const candidate = path.join(directory, "package.json");
      try {
        const data = JSON.parse(require("node:fs").readFileSync(candidate, "utf8"));
        if (data.name === name) { manifest = candidate; break; }
      } catch { /* keep walking package parents */ }
      directory = path.dirname(directory);
    }
  }
  if (!manifest) throw new Error(`Could not resolve the installed ${name} package from ${root}.`);
  const value = JSON.parse(require("node:fs").readFileSync(manifest, "utf8"));
  return { name, version: value.version, manifest, require };
}

export function packageBinary(root, packageName, binaryName) {
  const pkg = resolvePackage(root, packageName);
  const manifest = JSON.parse(pkg.require("node:fs").readFileSync(pkg.manifest, "utf8"));
  const binary = typeof manifest.bin === "string" ? manifest.bin : manifest.bin?.[binaryName];
  if (!binary) throw new Error(`The installed ${packageName} package does not expose ${binaryName}.`);
  return { ...pkg, executable: process.execPath, args: [path.resolve(path.dirname(pkg.manifest), binary)] };
}

export async function temporaryDirectory(prefix = "repoatlas-test-run-") {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

/** Spawn a runner without a shell and terminate its process group on abort/timeout. */
export function runProcess({ executable, args = [], cwd, env = process.env, signal, timeoutMs, maxOutputBytes = MAX_OUTPUT }) {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1) throw new TypeError("timeoutMs must be a positive integer.");
  const startedAt = new Date().toISOString();
  const runId = randomUUID();
  return new Promise((resolve) => {
    let timedOut = false;
    let cancelled = Boolean(signal?.aborted);
    let settled = false;
    let cleanupPromise = null;
    let cleanupError = null;
    let outputBytes = 0;
    let stdout = "";
    let stderr = "";
    const child = spawn(executable, args, {
      cwd,
      env,
      shell: false,
      windowsHide: true,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const append = (name) => (chunk) => {
      outputBytes += chunk.length;
      const available = Math.max(0, maxOutputBytes - (stdout.length + stderr.length));
      const value = chunk.toString("utf8").slice(0, available);
      if (name === "stdout") stdout += value;
      else stderr += value;
    };
    child.stdout.on("data", append("stdout"));
    child.stderr.on("data", append("stderr"));
    const terminate = () => {
      if (!child.pid) return Promise.resolve();
      if (process.platform === "win32") return terminateWindowsTree(child.pid);
      const groupId = -child.pid;
      try { process.kill(groupId, "SIGTERM"); }
      catch (error) { if (error?.code === "ESRCH") return Promise.resolve(); throw error; }
      return new Promise((resolve) => setTimeout(resolve, TERM_GRACE_MS))
        .then(() => {
          try { process.kill(groupId, "SIGKILL"); }
          catch (error) { if (error?.code !== "ESRCH") throw error; }
        });
    };
    const requestCleanup = () => {
      if (!child.pid) return Promise.resolve();
      cleanupPromise ??= terminate().catch((error) => { cleanupError = error; });
      return cleanupPromise;
    };
    child.once("spawn", () => { if (timedOut || cancelled) void requestCleanup(); });
    const onAbort = () => { cancelled = true; void requestCleanup(); };
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) void requestCleanup();
    const timer = setTimeout(() => { timedOut = true; void requestCleanup(); }, timeoutMs);
    timer.unref();
    const finish = (exitCode, error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      const finishedAt = new Date().toISOString();
      const status = error || cleanupError ? "error" : timedOut ? "timeout" : cancelled ? "cancelled" : "completed";
      resolve({ runId, status, exitCode: Number.isInteger(exitCode) ? exitCode : null,
        startedAt, finishedAt, stdout, stderr, outputBytes, outputTruncated: outputBytes > stdout.length + stderr.length,
        ...(error || cleanupError ? { error: [error?.message, cleanupError?.message].filter(Boolean).join("\n") } : {}) });
    };
    child.once("error", async (error) => {
      if (child.pid) await requestCleanup();
      finish(null, error);
    });
    child.once("close", async (code) => {
      if (process.platform !== "win32" || timedOut || cancelled) await requestCleanup();
      else cleanupPromise = Promise.resolve();
      await cleanupPromise;
      finish(code, null);
    });
  });
}

function terminateWindowsTree(pid) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let killer;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    };
    const timer = setTimeout(() => {
      try { killer?.kill("SIGKILL"); } catch { /* taskkill may already have exited */ }
      finish(new Error("taskkill did not finish before the cleanup deadline."));
    }, TASKKILL_TIMEOUT_MS);
    try {
      killer = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      killer.once("error", (error) => finish(error));
      killer.once("close", (code) => {
        // A normally exited root has no remaining tree. taskkill's not-found
        // status is expected only for normal completion, handled by caller.
        if (code === 0) finish();
        else finish(new Error(`taskkill exited with status ${code}.`));
      });
    } catch (error) { finish(error); }
  });
}
