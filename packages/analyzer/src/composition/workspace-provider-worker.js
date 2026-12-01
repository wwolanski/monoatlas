import { performance as clock } from "node:perf_hooks";
import process from "node:process";

process.on("message", async (message) => {
  if (!message || message.type !== "run") return;
  const startedAt = clock.now();
  const before = process.resourceUsage();
  try {
    const context = { ...(message.context ?? {}) };
    const output = await runTask(message.id, context);
    respond({ ok: true, output, performance: performanceRecord(message.id, startedAt, before) });
  } catch (error) {
    respond({
      ok: false,
      error: { code: "PROVIDER_ERROR", message: boundedMessage(error) },
      performance: performanceRecord(message.id, startedAt, before),
    });
  }
});

async function runTask(id, context) {
  if (id === "typecheck-project") {
    const { runWorkspaceTypecheckProject } = await import("#src/infrastructure/typescript/typecheck-project.js");
    return runWorkspaceTypecheckProject({ root: context.root, job: context.job,
      timeoutMs: context.timeoutMs, compiler: context.compiler });
  }
  if (id === "testing-static") {
    const { runWorkspaceTestingProvider } = await import("#src/composition/workspace-testing-analysis.js");
    return runWorkspaceTestingProvider(context);
  }

  let runner;
  switch (id) {
    case "tools":
      ({ runWorkspaceTools: runner } = await import("#src/composition/workspace-tools.js"));
      break;
    case "clients":
      ({ runWorkspaceClientAnalysis: runner } = await import("#src/composition/workspace-client-analysis.js"));
      break;
    case "servers":
      ({ runWorkspaceServerAnalysis: runner } = await import("#src/composition/workspace-server-analysis.js"));
      break;
    case "system":
      ({ runWorkspaceSystemAnalysis: runner } = await import("#src/composition/workspace-system-analysis.js"));
      break;
    default:
      throw new TypeError(`Unsupported workspace provider "${id}".`);
  }
  const { createResolverContext } = await import("#src/infrastructure/repository/resolver-context.js");
  context.resolverContext = createResolverContext();
  return runner(context);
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
