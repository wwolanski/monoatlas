import { performance as clock } from "node:perf_hooks";
import process from "node:process";

/** Translate Node IPC requests and resource measurements at the process boundary. */
export function listenForProviderTasks(runProvider) {
  process.on("message", async (message) => {
    if (!message || message.type !== "run") return;
    const startedAt = clock.now();
    const before = process.resourceUsage();
    try {
      const context = { ...(message.context ?? {}) };
      const output = await runProvider(message.id, context);
      respond({ ok: true, output, performance: performanceRecord(message.id, startedAt, before) });
    } catch (error) {
      respond({
        ok: false,
        error: { code: "PROVIDER_ERROR", message: boundedMessage(error) },
        performance: performanceRecord(message.id, startedAt, before),
      });
    }
  });
}

function performanceRecord(id, startedAt, before) {
  const after = process.resourceUsage();
  // maxRSS is this fresh worker's lifetime high-water mark in KiB; it excludes descendants.
  return {
    name: id,
    durationMs: Math.max(0, clock.now() - startedAt),
    cpuUserMicros: Math.max(0, after.userCPUTime - before.userCPUTime),
    cpuSystemMicros: Math.max(0, after.systemCPUTime - before.systemCPUTime),
    maxRssKiB: after.maxRSS,
  };
}

function boundedMessage(error) {
  const message = error instanceof Error ? error.message : String(error);
  return message.length > 4 * 1024 ? `${message.slice(0, 4 * 1024)}\n[message truncated]` : message;
}

function respond(message) {
  if (typeof process.send !== "function") {
    process.exitCode = 1;
    return;
  }
  // Keep IPC open until the parent terminates this process tree. That gives
  // the parent time to kill descendants on Windows, where taskkill /T needs
  // the worker to remain the live root of the process tree.
  process.send(message);
}
