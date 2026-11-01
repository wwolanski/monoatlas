import { performance as clock } from "node:perf_hooks";
import process from "node:process";
import { runWorkspaceClientAnalysis } from "#src/composition/workspace-client-analysis.js";
import { runWorkspaceServerAnalysis } from "#src/composition/workspace-server-analysis.js";
import { runWorkspaceSystemAnalysis } from "#src/composition/workspace-system-analysis.js";
import { runWorkspaceTools } from "#src/composition/workspace-tools.js";
import { createResolverContext } from "#src/infrastructure/repository/resolver-context.js";

const RUNNERS = Object.freeze({
  tools: runWorkspaceTools,
  clients: runWorkspaceClientAnalysis,
  servers: runWorkspaceServerAnalysis,
  system: runWorkspaceSystemAnalysis,
});

process.on("message", async (message) => {
  if (!message || message.type !== "run") return;
  const startedAt = clock.now();
  const before = process.resourceUsage();
  try {
    const runner = RUNNERS[message.id];
    if (!runner) throw new TypeError(`Unsupported workspace provider "${message.id}".`);
    const context = { ...(message.context ?? {}) };
    context.resolverContext = createResolverContext();
    const output = await runner(context);
    respond({ ok: true, output, performance: performanceRecord(message.id, startedAt, before) });
  } catch (error) {
    respond({
      ok: false,
      error: { code: "PROVIDER_ERROR", message: boundedMessage(error) },
      performance: performanceRecord(message.id, startedAt, before),
    });
  }
});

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
