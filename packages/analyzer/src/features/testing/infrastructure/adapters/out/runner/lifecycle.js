import { spawn } from "node:child_process";
import net from "node:net";
import { setTimeout as delay } from "node:timers/promises";

import { runProcess } from "#src/features/testing/infrastructure/adapters/out/runner/process.js";

function validateCommand(command, label) {
  if (!command || typeof command.executable !== "string" || !Array.isArray(command.args) || command.args.some((value) => typeof value !== "string")) {
    throw new TypeError(`${label} must declare an executable and string argv array.`);
  }
}

function startCommand(command, cwd, env, signal) {
  validateCommand(command, "participant.lifecycle.start");
  const child = spawn(command.executable, command.args, { cwd, env, shell: false,
    windowsHide: true, detached: process.platform !== "win32", stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr = `${stderr}${chunk.toString("utf8")}`.slice(-6000); });
  let spawnError;
  child.once("error", (error) => { spawnError = error; });
  const stop = () => new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) { resolve(); return; }
    const finish = () => resolve();
    child.once("close", finish);
    try {
      if (process.platform === "win32") child.kill("SIGTERM");
      else process.kill(-child.pid, "SIGTERM");
    } catch { resolve(); }
    setTimeout(() => {
      try {
        if (process.platform === "win32") child.kill("SIGKILL");
        else process.kill(-child.pid, "SIGKILL");
      } catch { /* process already exited */ }
      resolve();
    }, 1000).unref();
  });
  signal?.addEventListener("abort", stop, { once: true });
  return { child, stop, cwd, env, signal, get stderr() { return stderr; }, get spawnError() { return spawnError; } };
}

function tcpReady(target, timeoutMs) {
  const match = target.match(/^(.+):(\d+)$/);
  if (!match) return Promise.reject(new Error("TCP readiness target must be host:port."));
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: match[1], port: Number(match[2]) });
    const timer = setTimeout(() => { socket.destroy(); reject(new Error("TCP readiness probe timed out.")); }, timeoutMs);
    socket.once("connect", () => { clearTimeout(timer); socket.end(); resolve(); });
    socket.once("error", (error) => { clearTimeout(timer); reject(error); });
  });
}

async function readinessProbe(readiness, context) {
  if (readiness.kind === "http") {
    const response = await fetch(readiness.target, { signal: AbortSignal.timeout(Math.min(readiness.intervalMs, 3000)) });
    if (!response.ok) throw new Error(`HTTP readiness returned ${response.status}.`);
    return;
  }
  if (readiness.kind === "tcp") return tcpReady(readiness.target, Math.min(readiness.intervalMs, 3000));
  if (readiness.kind === "command") {
    validateCommand(readiness.command, "participant.lifecycle.readiness.command");
    const result = await runProcess({ ...readiness.command, cwd: context.cwd, env: context.env,
      timeoutMs: Math.min(readiness.intervalMs, 3000), signal: context.signal, maxOutputBytes: 2048 });
    if (result.status !== "completed") throw new Error(`Readiness command did not succeed: ${result.stderr || result.error || result.exitCode}.`);
    return;
  }
  throw new TypeError(`Unsupported participant readiness kind: ${readiness.kind}.`);
}

async function waitReady(readiness, context) {
  if (!readiness) return;
  const deadline = Date.now() + readiness.timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    if (context.signal?.aborted) throw new Error("Execution cancelled during participant readiness.");
    try { await readinessProbe(readiness, context); return; }
    catch (error) { lastError = error; }
    await delay(Math.min(readiness.intervalMs, Math.max(1, deadline - Date.now())), undefined,
      context.signal ? { signal: context.signal } : undefined).catch(() => {});
  }
  throw new Error(`Participant did not become ready within ${readiness.timeoutMs}ms: ${lastError?.message ?? "readiness probe failed"}`);
}

export async function startSuiteLifecycle(context) {
  const started = [];
  const errors = [];
  const env = { ...process.env };
  const commandContext = { cwd: context.cwd, env, signal: context.signal };
  try {
    for (const [index, prerequisite] of (context.suite.prerequisites ?? []).entries()) {
      const argv = prerequisite.argv;
      if (!Array.isArray(argv) || !argv.length) throw new TypeError(`suite.prerequisites.${index}.argv must contain an executable.`);
      const command = { executable: argv[0], args: argv.slice(1) };
      const result = await runProcess({ ...command, cwd: prerequisite.cwd ? `${context.root}/${prerequisite.cwd}` : context.cwd,
        env, timeoutMs: prerequisite.timeoutMs ?? context.suite.timeoutMs,
        signal: context.signal });
      if (result.status !== "completed") throw new Error(`Prerequisite ${index + 1} failed: ${result.stderr || result.error || result.exitCode}.`);
    }
    for (const participant of context.suite.participants ?? []) {
      const lifecycle = participant.lifecycle ?? {};
      if (!lifecycle.start) {
        if (lifecycle.readiness) await waitReady(lifecycle.readiness, commandContext);
        continue;
      }
      const process = startCommand(lifecycle.start, context.cwd, env, context.signal);
      started.push({ participant, process });
      if (lifecycle.readiness) await waitReady(lifecycle.readiness, commandContext);
      else {
        await new Promise((resolve, reject) => {
          if (process.child.exitCode !== null || process.child.signalCode !== null) {
            if (process.child.exitCode === 0) resolve();
            else reject(new Error(`Participant start command exited ${process.child.exitCode}: ${process.stderr}`));
            return;
          }
          const timer = setTimeout(() => reject(new Error(`Participant ${participant.owner ?? participant.resource ?? "resource"} start did not terminate or declare readiness.`)), context.suite.timeoutMs);
          timer.unref();
          process.child.once("close", (code) => {
            clearTimeout(timer);
            if (code === 0) resolve(); else reject(new Error(`Participant start command exited ${code}: ${process.stderr}`));
          });
        });
      }
      if (process.spawnError) throw process.spawnError;
    }
  } catch (error) {
    errors.push({ code: "TEST_PARTICIPANT_STARTUP", phase: "startup", message: error.message });
  }
  return { started, errors, commandContext };
}

export async function stopSuiteLifecycle(lifecycle, context) {
  if (!lifecycle) return [];
  const errors = [];
  for (const { participant, process } of [...lifecycle.started].reverse()) {
    try {
      if (participant.lifecycle?.cleanup) {
        validateCommand(participant.lifecycle.cleanup, "participant.lifecycle.cleanup");
        const result = await runProcess({ ...participant.lifecycle.cleanup, cwd: context.cwd, env: lifecycle.commandContext.env,
          timeoutMs: context.suite.timeoutMs, maxOutputBytes: 4096 });
        if (result.status !== "completed") errors.push({ code: "TEST_PARTICIPANT_CLEANUP", phase: "teardown",
          message: result.stderr || result.error || `Cleanup exited ${result.exitCode}.` });
      }
      await process.stop();
    } catch (error) { errors.push({ code: "TEST_PARTICIPANT_CLEANUP", phase: "teardown", message: error.message }); }
  }
  return errors;
}
