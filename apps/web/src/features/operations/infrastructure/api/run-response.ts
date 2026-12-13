import { parseRunFinal } from "@monoatlas/analyzer/run-events";

import type { OperationRun, OperationsWorkspace, QueuedOperation } from "@web/features/operations/application/use-cases/operations-runner.types.js";

export function check(valid: unknown): asserts valid {
  if (!valid) throw new Error("Invalid response from the local runner.");
}

export function record(value: unknown): Record<string, unknown> {
  check(value && typeof value === "object" && !Array.isArray(value));
  return value as Record<string, unknown>;
}

export function uuid(value: unknown): value is string {
  return typeof value === "string" && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);
}

export function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === "string");
}

export async function json(response: Response): Promise<Record<string, unknown>> {
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("This page did not return the local runner API.");
  }
  return record(await response.json());
}

export function bootstrap({ root, label, instanceId, capabilities, token }: Record<string, unknown>): { token: string; workspace: OperationsWorkspace } {
  check(typeof root === "string" && typeof label === "string" && typeof token === "string" && token);
  check(instanceId === undefined || uuid(instanceId));
  check(capabilities === undefined || (instanceId && strings(capabilities)));
  const workspace: OperationsWorkspace = { root, label, instanceId, capabilities };
  return { token, workspace };
}

export function admission({ id, state, startedAt }: Record<string, unknown>): QueuedOperation {
  check(uuid(id) && typeof startedAt === "string");
  check(state === "queued" || state === "running" || state === "completed" || state === "cancelled");
  return { id, state, startedAt };
}

function analysis(value: unknown, id: string): OperationRun["analysis"] {
  if (value === undefined) return;
  const { channel, protocolFault, final } = record(value);
  check(channel === "unavailable" || channel === "negotiating" || channel === "streaming" || channel === "complete" || channel === "interrupted");
  check(protocolFault === undefined || typeof protocolFault === "boolean");
  if (final === undefined) {
    check(channel !== "complete");
    return { channel, protocolFault };
  }
  const parsed = parseRunFinal(final);
  check(parsed.ok && parsed.value.runId === id && (channel === "complete" || channel === "interrupted"));
  return { channel, protocolFault, final: parsed.value };
}

function cancellation(value: unknown): OperationRun["cancellation"] {
  if (value === undefined) return;
  const { cause, forced, cleanup, acknowledgement } = record(value);
  check(cause === "user" || cause === "timeout" || cause === "output-limit" || cause === "stdin-failure" || cause === "shutdown");
  check(forced === undefined || typeof forced === "boolean");
  check(cleanup === undefined || cleanup === "confirmed" || cleanup === "residual");
  if (acknowledgement === undefined) return { cause, forced, cleanup };
  const { accepted, reason } = record(acknowledgement);
  check(typeof accepted === "boolean" && typeof reason === "string");
  check(["CANCELLED", "COMMIT_STARTED", "NOT_STARTED", "ALREADY_CANCELLED"].includes(reason));
  return { cause, forced, cleanup, acknowledgement: { accepted, reason } };
}

function download(value: unknown) {
  const { bytes, complete } = record(value);
  check(count(bytes) && typeof complete === "boolean");
  return { bytes, complete };
}

export function snapshot(body: Record<string, unknown>, id: string): OperationRun {
  const queued = admission(body);
  const { cleanup } = body;
  check(cleanup === undefined || cleanup === "confirmed" || cleanup === "residual");
  const { args, finishedAt, exitCode, signal, cancellationReason, stdout, stderr, outputDownloads } = body;
  check(queued.id === id && (args === undefined || (strings(args) && args.length <= 128)));
  check(finishedAt === undefined || typeof finishedAt === "string");
  check(exitCode == null || (typeof exitCode === "number" && Number.isSafeInteger(exitCode)));
  check(signal == null || typeof signal === "string");
  check(cancellationReason === undefined || typeof cancellationReason === "string");
  check(typeof stdout === "string" && typeof stderr === "string");
  const truncated = record(body.outputTruncated);
  check(typeof truncated.stdout === "boolean" && typeof truncated.stderr === "boolean");
  const downloads = outputDownloads === undefined ? undefined : record(outputDownloads);
  return {
    ...queued, cleanup, args, finishedAt, exitCode, signal, cancellationReason, stdout, stderr,
    outputTruncated: { stdout: truncated.stdout, stderr: truncated.stderr },
    outputDownloads: downloads && { stdout: download(downloads.stdout), stderr: download(downloads.stderr) },
    analysis: analysis(body.analysis, id), cancellation: cancellation(body.cancellation),
  };
}
