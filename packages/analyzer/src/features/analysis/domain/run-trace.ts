import { invalid, parseRunEvent, parseRunFinal, parseRunIpc } from "#src/features/analysis/domain/run-parsers.js";
import type { RunEvent, RunFinal, RunParseResult, RunTrace } from "#src/features/analysis/domain/run-types.types.js";

interface RunSequence {
  accept(event: RunEvent): boolean;
  finish(final: RunFinal): boolean;
}

type SequenceState = {
  attempts: Map<string, number>;
  cached: Set<string>;
  evidence: Map<string, Pick<RunEvent, "applicationId" | "freshness" | "bindingIds">>;
};

function acceptWorkAttempt(event: RunEvent, gap: boolean, state: SequenceState): boolean {
  const { workId, attempt } = event;
  if (!workId) return true;
  const current = state.attempts.get(workId) ?? 0;
  if (event.type === "CACHE_HIT") {
    if (current) return false;
    state.cached.add(workId);
  }
  if (event.type === "ATTEMPT_STARTED" && attempt !== undefined) {
    if (state.cached.has(workId) || attempt <= current || (!gap && attempt !== current + 1)) return false;
    state.attempts.set(workId, attempt);
  } else if (attempt !== undefined && event.type !== "REPLY_IGNORED" &&
    (state.cached.has(workId) || attempt < current || (!gap && current !== attempt))) return false;
  return true;
}

function acceptEvidence(event: RunEvent, gap: boolean,
  evidence: SequenceState["evidence"]): boolean {
  const { applicationId } = event;
  if (event.type === "EVIDENCE_COMMITTED" && applicationId) {
    const ids = event.evidenceIds ?? [];
    if (ids.some((id) => evidence.has(id))) return false;
    const source = { applicationId, freshness: event.freshness, bindingIds: event.bindingIds };
    for (const id of ids) evidence.set(id, source);
  }
  if (event.type === "ASSESSMENT_RECORDED" && applicationId && event.verdict) {
    for (const id of event.evidenceIds ?? []) {
      const source = evidence.get(id);
      if (!source) {
        if (!gap) return false;
        continue;
      }
      if (source.applicationId !== applicationId || source.freshness !== event.freshness) return false;
      if (!event.referencesOmitted && !source.bindingIds?.some((binding) => event.bindingIds?.includes(binding))) return false;
    }
  }
  return true;
}

function evictOldSequenceFacts(state: SequenceState, capacity: number): boolean {
  let incomplete = false;
  for (const entries of [state.attempts, state.cached, state.evidence]) {
    while (entries.size > Math.max(0, capacity)) {
      const first = entries.keys().next();
      if (first.done) break;
      entries.delete(first.value);
      incomplete = true;
    }
  }
  return incomplete;
}

/** Consume already decoded events in order. The transport handles duplicates and explicit losses. */
export function createRunSequence(runId: string, capacity = Infinity): RunSequence {
  let previous: RunEvent | undefined;
  let command: string | undefined;
  let committed: RunFinal | undefined;
  let plan = false;
  let incomplete = false;
  const state: SequenceState = {
    attempts: new Map(),
    cached: new Set(),
    evidence: new Map(),
  };

  function accept(event: RunEvent): boolean {
    const last = previous?.seq ?? 0;
    if (committed || previous?.type === "RUN_TERMINATED" || event.runId !== runId ||
      event.seq <= last || event.elapsedMs < (previous?.elapsedMs ?? 0)) return false;
    const gap = incomplete || event.seq > last + 1;
    if (event.type === "PLAN_READY" && plan) return false;
    if (event.type === "RUN_OPENED") command = event.command;
    if (event.type === "PLAN_READY") plan = true;
    if (!acceptWorkAttempt(event, gap, state) || !acceptEvidence(event, gap, state.evidence)) return false;
    incomplete = gap;
    // After eviction we can still reject impossible ordering and identity, but
    // missing prior evidence or attempts may have fallen outside the window.
    incomplete ||= evictOldSequenceFacts(state, capacity);
    previous = event;
    return true;
  }

  function finish(final: RunFinal): boolean {
    if (committed) return JSON.stringify(final) === JSON.stringify(committed);
    if (final.runId !== runId || final.seq < (previous?.seq ?? 0)) return false;
    if (final.kind === "not-started") {
      if (previous) return false;
    } else {
      if (command && command !== final.command) return false;
      if (previous?.type === "RUN_TERMINATED") {
        if (final.seq !== previous.seq || previous.outcome !== final.outcome ||
          (previous.reportFingerprint ?? null) !== final.evidenceFingerprint) return false;
      } else if (final.seq === previous?.seq) return false;
    }
    committed = final;
    return true;
  }
  return { accept, finish };
}

function readTrace(text: string): RunParseResult<RunTrace> {
  const trace: RunTrace = { events: [], gaps: [], final: null, truncated: !text.endsWith("\n") };
  let sequence: RunSequence | undefined;
  let runId: string | undefined;
  let watermark = 0;
  let terminal = false;
  function missing(to: number) {
    if (to <= watermark) return;
    const gap = trace.gaps.at(-1);
    if (gap && gap.to === watermark) gap.to = to;
    else trace.gaps.push({ from: watermark + 1, to });
    watermark = to;
  }
  let offset = 0;
  while (offset < text.length) {
    const end = text.indexOf("\n", offset);
    if (end < 0) break;
    if (end - offset > 32768) return invalid("line", "FRAME_TOO_LARGE");
    const line = text.slice(offset, end);
    if (new TextEncoder().encode(line).length > 32768) return invalid("line", "FRAME_TOO_LARGE");
    const raw: unknown = JSON.parse(line);
    offset = end + 1;
    if (!raw || typeof raw !== "object" || !("runId" in raw) || typeof raw.runId !== "string") return invalid("runId");
    if (!("apiVersion" in raw)) return invalid("apiVersion");
    runId ??= raw.runId;
    if (runId !== raw.runId) return invalid("runId");
    sequence ??= createRunSequence(runId);
    if (raw.apiVersion === "monoatlas.run-final/v1") {
      const parsed = parseRunFinal(raw);
      if (!parsed.ok || parsed.value.seq < watermark || !sequence.finish(parsed.value)) return invalid("final");
      trace.final = parsed.value;
      missing(parsed.value.seq);
    } else if (terminal || trace.final) return invalid("seq");
    else if (raw.apiVersion === "monoatlas.run-ipc/v1") {
      const parsed = parseRunIpc(raw);
      if (!parsed.ok || parsed.value.type !== "LOSS" || parsed.value.first <= watermark) return invalid("loss");
      missing(parsed.value.last);
    } else {
      const parsed = parseRunEvent(raw);
      if (!parsed.ok || parsed.value.seq <= watermark || !sequence.accept(parsed.value)) return invalid("event");
      const event = parsed.value;
      missing(event.seq - 1);
      terminal = event.type === "RUN_TERMINATED";
      watermark = event.seq;
      trace.events.push(event);
    }
  }
  if (!sequence) return invalid("trace", "EMPTY_TRACE");
  if (!trace.final) trace.truncated = true;
  return { ok: true, value: trace };
}

export function parseRunTrace(input: string | Uint8Array): RunParseResult<RunTrace> {
  try {
    const limit = 10 * 1024 * 1024;
    if (input.length > limit) return invalid("trace", "TRACE_TOO_LARGE");
    const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
    if (bytes.byteLength > limit) return invalid("trace", "TRACE_TOO_LARGE");
    return readTrace(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return invalid("trace", "INVALID_TRACE");
  }
}

export function filterRunEvents(events: readonly RunEvent[], filter: Partial<Pick<RunEvent,
  "seq" | "workId" | "rule" | "owner" | "applicationId" | "type">>): RunEvent[] {
  return events.filter(event => Object.entries(filter).every(([key, value]) =>
    value === undefined || event[key as keyof RunEvent] === value));
}
