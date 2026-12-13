import { runEventSchema, runFinalSchema, runIpcSchema } from "#src/features/analysis/domain/run-schemas.js";
import type { WireSchema } from "#src/features/analysis/domain/run-schemas.types.js";
import type { RunEvent, RunFinal, RunIpc, RunParseResult } from "#src/features/analysis/domain/run-types.types.js";
import { validateEvent, validateFinal, validateIpc } from "#src/features/analysis/domain/run-validators.js";

type Fields = Record<string, unknown>;
export function invalid(path: string, code = "INVALID_FRAME"): RunParseResult<never> {
  return { ok: false, issues: [{ path, code }] };
}

const encoder = new TextEncoder();
const maxBytes = 32 * 1024;
function bounded(value: unknown, budget: { left: number }, depth = 0): boolean {
  if (depth > 8 || --budget.left < 0) return false;
  if (typeof value === "string") return (budget.left -= value.length) >= 0;
  if (value === null || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object") return false;
  if (Array.isArray(value) && value.length > 512) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && prototype !== null && prototype !== Object.prototype) return false;
  const keys = Object.keys(value);
  return keys.length <= 512 && keys.every(key => {
    const field = Object.getOwnPropertyDescriptor(value, key);
    return field && "value" in field && (budget.left -= key.length) >= 0 && bounded(field.value, budget, depth + 1);
  });
}

function project(value: Fields, schema: WireSchema): Fields {
  const clean: Fields = {};
  for (const [key, spec] of Object.entries(schema.properties)) {
    if (!Object.hasOwn(value, key)) continue;
    const field = value[key];
    if (spec && typeof spec === "object" && "properties" in spec) {
      clean[key] = project(field as Fields, spec as WireSchema);
    } else clean[key] = field;
  }
  return clean;
}

function read<T>(value: unknown, schema: { oneOf: WireSchema[] }, validate: (input: unknown) => boolean,
  check: (input: T, raw: Fields) => boolean, tag = "type"): RunParseResult<T> {
  try {
    if (!bounded(value, { left: maxBytes })) return invalid("$", "UNBOUNDED_FRAME");
    const text = JSON.stringify(value);
    if (encoder.encode(text).length > maxBytes) return invalid("$", "FRAME_TOO_LARGE");
    const decoded: unknown = JSON.parse(text);
    if (!decoded || typeof decoded !== "object" || Array.isArray(decoded) || !validate(decoded)) return invalid("$");
    const raw = decoded as Fields;
    const shape = schema.oneOf.find(item => (item.properties[tag] as { const: string }).const === raw[tag]);
    if (!shape) return invalid(tag);
    const dto = project(raw, shape) as T;
    return check(dto, raw) ? { ok: true, value: dto } : invalid(tag, "INCONSISTENT_FRAME");
  } catch {
    return invalid("$");
  }
}

function validEvent(event: RunEvent, raw: Fields) {
  const { type, seq, eventId, causeId, referencesOmitted, referencesTotal } = event;
  if (eventId !== "e" + seq || (event.from === undefined) !== (event.to === undefined)) return false;
  if (type === "RUN_OPENED") return seq === 1 && !Object.hasOwn(raw, "causeId");
  if (!causeId || !(Number(causeId.slice(1)) < seq)) return false;
  if (type === "CACHE_HIT" && Object.hasOwn(raw, "attempt")) return false;
  if (referencesOmitted !== undefined || referencesTotal !== undefined) {
    const retained = [event.bindingIds, event.evidenceIds, event.originIds, event.gaps]
      .reduce((n, ids) => n + (ids?.length ?? 0), 0);
    if (!referencesOmitted || referencesTotal !== referencesOmitted + retained) return false;
  }
  if (type === "ASSESSMENT_RECORDED" || type === "EVIDENCE_COMMITTED") {
    if (!event.verdict && !event.reason) return false;
    if (type === "EVIDENCE_COMMITTED" && (!event.bindingIds?.length || !event.evidenceIds?.length || event.verdict)) return false;
    if (event.verdict === "inconclusive" && !event.reason && !event.gaps?.length) return false;
    if (event.verdict === "passed" && (event.freshness !== "current" || event.gaps?.length)) return false;
    if (event.verdict && event.verdict !== "inconclusive" && !event.evidenceIds?.length) return false;
  }
  return true;
}

export function parseRunEvent(value: unknown): RunParseResult<RunEvent> {
  return read(value, runEventSchema, validateEvent, validEvent);
}

export function parseRunFinal(value: unknown): RunParseResult<RunFinal> {
  return read<RunFinal>(value, runFinalSchema, validateFinal, (final, raw) => {
    if (final.kind === "not-started") return !["ok", "status", "outcome", "reportVersion"].some(key => key in raw);
    if (final.ok !== (final.status === "observed" || final.status === "partial")) return false;
    if (final.ok && (final.analysisErrors || final.diagnostics.error || final.outcome !== "completed")) return false;
    if (final.status === "observed" && (final.omittedOwners || final.coverageGaps)) return false;
    return true;
  }, "kind");
}

export function parseRunIpc(value: unknown): RunParseResult<RunIpc> {
  return read<RunIpc>(value, runIpcSchema, validateIpc, (frame, raw) => {
    switch (frame.type) {
      case "HELLO": return !Object.hasOwn(raw, "runId");
      case "LOSS": return frame.first <= frame.last;
      case "EVENT": {
        const parsed = parseRunEvent(frame.event);
        if (!parsed.ok || parsed.value.runId !== frame.runId) return false;
        frame.event = parsed.value;
        return true;
      }
      case "FINAL": {
        const parsed = parseRunFinal(frame.final);
        if (!parsed.ok || parsed.value.runId !== frame.runId) return false;
        frame.final = parsed.value;
        return true;
      }
      case "CANCEL_ACK": return frame.accepted === (frame.reason === "CANCELLED");
      default: return true;
    }
  });
}
