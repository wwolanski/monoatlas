import { randomUUID } from "node:crypto";

import type { AnalysisReport } from "#src/features/analysis/domain/run-options.types.js";
import { parseRunEvent, parseRunFinal } from "#src/features/analysis/domain/run-parsers.js";
import type { RunObservation, RunObserverOptions, RunFinal, RunEvent } from "#src/features/analysis/domain/run-types.types.js";

function opaqueReferences() {
  const identities = new Map<string, Map<string, string>>();
  function ref(prefix: string, value: string) {
    const ids = identities.get(prefix) ?? new Map<string, string>();
    identities.set(prefix, ids);
    const id = ids.get(value) ?? prefix + (ids.size + 1);
    ids.set(value, id);
    return id;
  }
  return (input: RunObservation) => {
    const observation = { ...input };
    if (input.rule && !/^[A-Z]{2,20}-[0-9]{3}$/.test(input.rule)) observation.rule = ref("R", input.rule);
    if (input.owner) observation.owner = ref("O", input.owner);
    if (input.applicationId) observation.applicationId = ref("A", input.applicationId);
    if (input.executor) observation.executor = ref("X", input.executor);
    if (input.workId) observation.workId = ref("W", input.workId);
    if (input.lease) observation.lease = ref("L", input.lease);
    let total = 0;
    let omitted = 0;
    for (const [key, prefix] of [["bindingIds", "B"], ["evidenceIds", "E"], ["originIds", "D"], ["gaps", ""]] as const) {
      const ids = input[key];
      if (!ids) continue;
      total += ids.length;
      omitted += Math.max(0, ids.length - 64);
      observation[key] = ids.slice(0, 64).map(id => prefix ? ref(prefix, id) : id);
    }
    if (omitted) {
      observation.referencesTotal = total;
      observation.referencesOmitted = omitted;
    }
    return Object.fromEntries(Object.entries(observation).filter(([, value]) => value !== undefined));
  };
}

function freeze<T extends object>(dto: T): T {
  for (const value of Object.values(dto)) if (value && typeof value === "object") Object.freeze(value);
  return Object.freeze(dto);
}

function summary(report: AnalysisReport, runId: string, seq: number, outcome: string, limitations: Set<string>): RunFinal {
  const coverageGaps = report.coverage ? report.execution.records.filter(record => {
    if (!record || typeof record !== "object" || !("status" in record) || record.status !== "completed") return true;
    return "scope" in record && record.scope && typeof record.scope === "object" &&
      "coverage" in record.scope && record.scope.coverage === "unknown";
  }).length : null;
  if (report.limitations.length) limitations.add("PARTIAL_COVERAGE");
  return {
    apiVersion: "monoatlas.run-final/v1", kind: "committed", runId, seq, outcome,
    command: report.command, reportVersion: report.apiVersion, status: report.status, ok: report.ok,
    diagnostics: { error: report.summary.errors, warning: report.summary.warnings, info: report.summary.info },
    analysisErrors: report.errors.length, unknown: report.unknown.length,
    selectedOwners: report.scope?.selectedWorkspaceIds.length ?? null,
    omittedOwners: report.scope?.omittedWorkspaceIds.length ?? null,
    coverageGaps, freshness: report.freshness.status, evidenceFingerprint: report.evidenceFingerprint ?? null,
    limitations: [...limitations],
  };
}

interface RunEmitter {
  runId: string;
  emit(input: RunObservation): string;
  finish(report: AnalysisReport, outcome: string, reason: string): Promise<void>;
  flush(): Promise<void>;
}

/** Single sequence allocator. Delivery runs outside actor dispatch and never waits on observers. */
export function createRunEmitter({ runId = randomUUID(), onRunEvent, onRunFinal }: RunObserverOptions = {}): RunEmitter {
  const started = performance.now();
  const sanitize = opaqueReferences();
  const limitations = new Set<string>();
  let seq = 0;
  let closed = false;
  let delivering = false;
  let pending = 0;
  const lost = () => { limitations.add("TRACE_LOSS"); };
  function deliver<T extends RunEvent | RunFinal>(value: T, observer: (data: T) => unknown) {
    const bytes = Buffer.byteLength(JSON.stringify(value));
    if ("eventId" in value && pending + bytes > 2 * 1024 * 1024 - 32768 && value.type !== "RUN_TERMINATED") {
      lost();
      return;
    }
    pending += bytes;
    queueMicrotask(() => {
      delivering = true;
      try {
        Promise.resolve(observer(freeze(value))).catch(lost).finally(() => { pending -= bytes; });
      } catch {
        pending -= bytes;
        lost();
      } finally {
        delivering = false;
      }
    });
  }

  function emit(input: RunObservation): string {
    if (closed || delivering || (seq === 0) !== (input.type === "RUN_OPENED")) return "e" + seq;
    const eventId = "e" + ++seq;
    if (input.type === "RUN_TERMINATED") closed = true;
    if (!onRunEvent) return eventId;
    try {
      const origin = /^(WORK_|CACHE_|ATTEMPT_|REPLY_|DEADLINE_|RETRY_|CLEANUP_)/.test(input.type) ? "work" : "root";
      const result = parseRunEvent({
        ...sanitize(input), apiVersion: "monoatlas.run-event/v1", runId, seq, eventId, origin,
        elapsedMs: Math.max(0, Math.floor(performance.now() - started)),
        ...(seq > 1 ? { causeId: input.causeId ?? "e" + (seq - 1) } : {}),
      });
      if (!result.ok) lost();
      else {
        if (result.value.referencesOmitted) limitations.add("REFERENCES_CLIPPED");
        deliver(result.value, onRunEvent);
      }
    } catch { lost(); }
    return eventId;
  }

  const flush = () => new Promise<void>(resolve => queueMicrotask(resolve));
  async function finish(report: AnalysisReport, outcome: string, reason: string) {
    if (closed || delivering || !seq) return;
    emit({ type: "RUN_TERMINATED", outcome, reason, reportFingerprint: report.evidenceFingerprint });
    await flush();
    if (onRunFinal) {
      try {
        const final = parseRunFinal(summary(report, runId, seq, outcome, limitations));
        if (final.ok) deliver(final.value, onRunFinal);
      } catch { lost(); }
      await flush();
    }
  }
  return { runId, emit, finish, flush };
}
