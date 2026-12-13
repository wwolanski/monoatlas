import { parseArguments } from "#cli/arguments.js";
import type { CliResult } from "#cli/cli-contract.types.js";
import type { RunObservation } from "#cli/run-observation.types.js";
import { runParsed } from "#cli/run-parsed.js";
import { createSupervisor, sendMessage } from "#cli/run-supervisor.js";
import type { openRunTrace } from "#cli/run-trace.js";

import type { RunEvent, RunFinal } from "@monoatlas/analyzer/run-events";

type Writer = ReturnType<typeof openRunTrace>;

export function progressEligible({ command, forwarded }: { command: string; forwarded: readonly string[] }): boolean {
  if (!["check", "lint", "repo", "typecheck", "dead-code"].includes(command)) return false;
  return forwarded.length === 0 || (["check", "lint"].includes(command) &&
    forwarded.every((argument) => argument === "--checks-only" || argument === "--eslint-only") &&
    new Set(forwarded).size === 1);
}

// Only the executable owns parent IPC and consumes process environment.
// Programmatic runMonoAtlas calls never negotiate or inherit a trace sink.
async function execute(argv: string[]): Promise<CliResult> {
  const root = process.cwd();
  const ipc = process.connected && typeof process.send === "function";
  const supervised = ipc && process.env.MONOATLAS_SUPERVISED === "1";
  const trace = !ipc && process.env.MONOATLAS_RUN_TRACE === "1" && !process.env.MONOATLAS_SUPERVISED;
  delete process.env.MONOATLAS_RUN_TRACE;
  delete process.env.MONOATLAS_SUPERVISED;
  const supervisor = supervised ? createSupervisor() : undefined;
  if (supervised) sendMessage({ apiVersion: "monoatlas.supervisor/v1", type: "ATTACH" }, () => {});
  const channel = ipc ? await import("#cli/run-channel.js").then(({ connectRunChannel }) => connectRunChannel())
    .catch(() => undefined) : undefined;
  let writer: Writer;
  let eligible = false;
  let finalized = false;
  let opened = false;
  let skipped = false;
  const onRunFinal = (final: RunFinal) => {
    if (finalized) return;
    finalized = true;
    channel?.onRunFinal(final);
    writer?.onRunFinal(final);
  };
  try {
    let parsed;
    try {
      parsed = parseArguments(argv, { root });
    } catch (error) {
      channel?.ready(false);
      throw error;
    }
    eligible = progressEligible(parsed);
    channel?.ready(eligible);
    if (!supervised && !channel && process.connected) process.disconnect?.();
    const observation: RunObservation = {
      supervisor,
      async start(repositoryRoot) {
        const base = supervisor ? { supervisor } : {};
        if (!eligible) return base;
        if (trace) {
          writer = await import("#cli/run-trace.js").then(({ openRunTrace }) => openRunTrace(repositoryRoot))
            .catch(() => undefined);
        }
        // Let pending CANCEL messages run after loading synchronous command dependencies.
        if (channel) await new Promise<void>(resolve => setImmediate(() => setImmediate(resolve)));
        const sink = channel?.options() ?? writer;
        if (!sink) return base;
        return {
          ...base, ...(channel ? sink : { runId: sink.runId }),
          onRunEvent(event: RunEvent) { opened = true; sink.onRunEvent(event); },
          onRunFinal,
        };
      },
    };
    const result = await runParsed(parsed, { root, observation });
    skipped = "status" in result && result.status === "not-run";
    return result;
  } finally {
    const runId = channel?.runId ?? writer?.runId;
    if (eligible && runId && !opened && !finalized) {
      onRunFinal({ apiVersion: "monoatlas.run-final/v1", kind: "not-started", runId, seq: 0,
        reason: skipped ? "PREFLIGHT_SKIPPED" : "PREFLIGHT_FAILED" });
    }
    writer?.close();
    await channel?.close();
    supervisor?.close();
    if (ipc && process.connected) process.disconnect?.();
  }
}

export async function runCliProcess(argv: string[]): Promise<void> {
  try {
    const result = await execute(argv);
    process.exitCode = result.exitCode ?? (result.ok ? 0 : 1);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const preview = message.slice(0, 3000).split("\n", 30).join("\n");
    console.error(`MonoAtlas failed: ${preview}${preview.length < message.length ? "… (error shortened)" : ""}`);
    process.exitCode = 1;
  }
}
