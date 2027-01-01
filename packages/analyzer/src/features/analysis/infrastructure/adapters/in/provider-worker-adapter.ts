import { performance as clock } from "node:perf_hooks";
import process from "node:process";

import type { RunProviderPort } from "#src/features/analysis/application/ports/in/types/run-provider-port.js";
import { identity, isProviderRequest } from "#src/features/analysis/domain/provider-protocol.js";
import type { Data } from "#src/features/analysis/domain/provider-protocol.types.js";

/** A worker cannot dispatch before registration or survive a lost parent while idle. */
export function listenForProviderTasks(runProvider: RunProviderPort<Data, unknown>): void {
  process.once("disconnect", () => process.exit(1));
  process.once("message", (message) => { void dispatch(message); });
  async function dispatch(message: unknown) {
    if (!process.connected || !isProviderRequest(message)) process.exit(1);
    const startedAt = clock.now();
    const before = process.resourceUsage();
    const respond = (result: { ok: true; output: unknown } | { ok: false; error: { code: string; message: string } }) => {
      if (!process.connected || !process.send) process.exit(1);
      process.send({
        ...identity(message),
        type: "result",
        ...result,
        performance: performanceRecord(message.id, startedAt, before),
      }, (error: Error | null) => {
        if (error) process.exit(1);
      });
    };
    // Retain a live root until the parent can terminate the Windows process tree.
    process.channel?.ref();
    let code = "PROVIDER_ERROR";
    try {
      const output = await runProvider(message.id, message.context);
      code = "PROVIDER_SERIALIZATION";
      respond({ ok: true, output });
    } catch (error) {
      respond({ ok: false, error: { code, message: boundedMessage(error) || "Provider failed." } });
    }
  }
}

function performanceRecord(id: string, startedAt: number, before: NodeJS.ResourceUsage) {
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

function boundedMessage(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return message.length > 4 * 1024 ? `${message.slice(0, 4 * 1024)}\n[message truncated]` : message;
}
