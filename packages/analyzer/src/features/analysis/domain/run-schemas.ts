import type { RunEventType, RunIpc } from "#src/features/analysis/domain/run-types.js";

type Fields = Record<string, unknown>;
export interface WireSchema {
  type: "object";
  properties: Fields;
  required: string[];
}

function shape(fields: Fields, optional: Fields = {}): WireSchema {
  return { type: "object", properties: { ...fields, ...optional }, required: Object.keys(fields) };
}
const either = (...values: string[]) => ({ enum: values });
const pattern = (value: string) => ({ type: "string", pattern: `^${value}$` });
const integer = { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
const positive = { ...integer, minimum: 1 };
const nullable = (schema: Fields) => ({ anyOf: [schema, { type: "null" }] });
const array = (items: Fields, maxItems = 64) => ({ type: "array", items, maxItems });
const runId = pattern("[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}");
const eventId = pattern("e[1-9][0-9]{0,15}");
const ref = (prefix: string) => pattern(prefix + "[1-9][0-9]{0,15}");
const digest = pattern("(?:sha256:)?[0-9a-f]{64}");
const command = either("check", "repo", "lint", "typecheck", "dead-code");
const outcome = either("completed", "cancelled", "failed");
const freshness = either("current", "unknown", "stale");
const scope = either("project", "paths", "repository", "empty");
interface ReasonDefinition {
  coverage: "unchanged" | "gap" | "excluded" | "violation" | "covered";
  retry: "never" | "transient-read" | "cold-compiler";
  action: string;
}

const definitions: Record<string, ReasonDefinition> = {};
function explain(codes: string[], coverage: ReasonDefinition["coverage"], action: string,
  retry: ReasonDefinition["retry"] = "never") {
  for (const code of codes) definitions[code] = Object.freeze({ coverage, retry, action });
}
explain(["NOT_SELECTED", "OWNER_OMITTED", "OUT_OF_SCOPE"], "excluded", "Review the requested command and scope.");
explain(["DISABLED", "RULE_DISABLED", "TOOL_DISABLED"], "excluded", "Review enabled rules and tool settings.");
explain(["EXCEPTED"], "excluded", "Inspect the applicable exception and its scope.");
explain(["UNAVAILABLE", "UNAVAILABLE_PROVIDER", "MISSING_PRODUCER", "UNKNOWN_EXECUTOR"], "gap",
  "Check the executor binding and installed toolchain.");
explain(["WORK_SKIPPED", "WORK_BLOCKED"], "gap", "Review why the selected execution was skipped or blocked.");
explain(["UNKNOWN_ELEMENT", "UNSUPPORTED_PROFILE"], "gap",
  "Check the executor's recognized element and the target owner's declared profile.");
explain(["PREREQUISITE_MISSING"], "gap", "Inspect the first failed prerequisite.");
explain(["INVALID_REPLY"], "gap", "Check the provider version and its result contract.");
explain(["LATE_REPLY"], "unchanged", "Inspect the accepted attempt and its deadline.");
explain(["INPUTS_CHANGED", "NOT_CURRENT", "STALE_EVIDENCE"], "gap", "Stabilize inputs before starting a new analysis.");
explain(["CANCELLED", "PROVIDER_CANCELLED"], "gap", "Check cancellation and cleanup before starting again.");
explain(["CLEANUP_FAILED"], "gap", "Confirm all analysis resources have stopped before starting again.");
explain(["COMMIT_FAILED"], "gap", "Inspect finalization errors and available storage.");
explain(["PROVIDER_TIMEOUT"], "gap", "Review the work budget and provider duration.");
explain(["SUCCESS", "READY", "STARTED", "SELECTED", "COMPLETED"], "unchanged", "Check the recorded assessment for coverage.");
explain(["TRANSIENT_FAILURE"], "gap", "Check remaining attempts and input stability.", "transient-read");
explain(["COLD_FALLBACK"], "gap", "Inspect the compiler result without restored state.", "cold-compiler");
explain(["COLD_FALLBACK_REJECTED"], "gap", "Inspect the compiler diagnostics and configuration before starting a new analysis.");
explain(["RETRY_DENIED"], "gap", "Check whether inputs changed or the attempt budget expired.");
explain(["PROVIDER_ERROR", "PROVIDER_FAILED", "EXECUTION_FAILED", "FAILED"], "gap", "Inspect the provider error in the analysis report.");
explain(["COMMIT_STARTED"], "unchanged", "Wait for the committed result before starting again.");
explain(["INVALID_CONFIGURATION", "PLANNING_FAILED"], "gap", "Review configuration issues before starting again.");
explain(["UNKNOWN_APPLICABILITY", "UNRESOLVED_INPUT", "UNPROVEN_EMPTY_SCOPE"], "gap",
  "Check the resolved decision, its inputs and applicable targets.");
explain(["MISSING_EVIDENCE", "PARTIAL_COVERAGE", "UNKNOWN_COVERAGE", "UNKNOWN"], "gap",
  "Compare the requested targets with the evidence retained for this rule.");
explain(["CURRENT_VIOLATION"], "violation", "Review the finding and its suggested repair.");
explain(["COMPLETE_COVERAGE"], "covered", "Verify the scope and freshness before relying on this assessment.");
export const runReasons = Object.freeze(definitions);
const reason = either(...Object.keys(runReasons));
const state = either("idle", "loading", "executing", "draining", "opening", "planning", "ready", "waiting", "running", "cleanup", "retrying", "retryWait", "settled",
  "cancelled", "completed", "failed", "finalizing", "closed", "blocked", "pending", "retry", "dispatching");
const bindingIds = array(ref("B"));
const workId = ref("W");
const rule = pattern("(?:[A-Z]{2,20}-[0-9]{3}|R[1-9][0-9]{0,15})");
const owner = ref("O");
const applicationId = ref("A");
const binding = { bindingIds, applicationId, rule, owner, executor: ref("X"), targetSlice: scope,
  originIds: array(ref("D")), control: either("enabled", "disabled"), reason };
const evidence = { bindingIds, evidenceIds: array(ref("E")), applicationId, scope, freshness, gaps: array(reason) };
const attempt = { workId, attempt: positive, reason };
const cleanup = { lease: ref("L"), resourceClass: either("worker", "process", "provider") };
const intent = { initiator: either("signal", "deadline", "user", "server") };

function event(type: RunEventType, fields: Fields, optional: Fields = {}, origin = "root") {
  return shape({
    apiVersion: { const: "monoatlas.run-event/v1" }, runId, seq: positive, eventId, elapsedMs: integer,
    origin: { const: origin }, type: { const: type }, ...(type === "RUN_OPENED" ? {} : { causeId: eventId }), ...fields,
  }, { from: state, to: state, referencesTotal: positive, referencesOmitted: positive, ...optional });
}

export const runEventSchema = { oneOf: [
  event("RUN_OPENED", { command }),
  event("PLAN_READY", { planDigest: digest, toolchainDigest: nullable(digest), workCount: integer,
    bindingCount: integer, budgets: shape({ concurrency: positive, memoryBudgetMb: positive, workerMemoryMb: positive, timeoutMs: positive }) }),
  event("BINDING_SELECTED", { ...binding, workId }),
  event("BINDING_SKIPPED", binding, { workId }),
  event("WORK_READY", { workId, bindingIds }, { reason }, "work"),
  event("CACHE_HIT", { workId, bindingIds, producerDigest: digest }, {}, "work"),
  event("CACHE_MISS", { workId, bindingIds }, { reason }, "work"),
  event("WORK_SETTLED", { workId, bindingIds, disposition: either("completed", "failed", "cancelled", "timed-out",
    "blocked", "skipped", "unavailable", "cached") }, { reason }, "work"),
  event("ATTEMPT_STARTED", { ...attempt, lease: ref("L"), remainingMs: integer }, { bindingIds }, "work"),
  ...(["REPLY_ACCEPTED", "REPLY_IGNORED", "DEADLINE_REACHED"] as const).map(type =>
    event(type, attempt, { bindingIds, evidenceIds: array(ref("E")) }, "work")),
  event("RETRY_SCHEDULED", { ...attempt, delayMs: integer }, { bindingIds }, "work"),
  event("CANCEL_REQUESTED", { ...intent, reason }),
  event("CANCEL_ACCEPTED", { reason }, intent),
  event("CANCEL_REJECTED", { reason }, intent),
  ...(["CLEANUP_CONFIRMED", "CLEANUP_FAILED"] as const).map(type =>
    event(type, cleanup, { workId, attempt: positive, bindingIds, reason }, "work")),
  ...(["EVIDENCE_COMMITTED", "ASSESSMENT_RECORDED"] as const).map(type =>
    event(type, evidence, { rule, owner, workId, attempt: positive, producerDigest: digest, verdict: either("passed", "violated", "inconclusive"), reason })),
  event("RUN_TERMINATED", { outcome, reason }, { reportFingerprint: digest }),
] };

const count = nullable(integer);
const flag = { type: "boolean" };
const finalFields = { apiVersion: { const: "monoatlas.run-final/v1" }, runId };
export const runFinalSchema = { oneOf: [
  shape({ ...finalFields, kind: { const: "not-started" }, seq: { const: 0 },
    reason: either("PREFLIGHT_SKIPPED", "PREFLIGHT_FAILED", "NOT_STARTED", "CANCELLED") }),
  shape({ ...finalFields, kind: { const: "committed" }, seq: { ...positive, minimum: 2 }, outcome,
    command, reportVersion: { const: "monoatlas.analysis/v2" }, status: either("observed", "partial", "unknown", "error"),
    ok: flag, diagnostics: shape({ error: count, warning: count, info: count }), analysisErrors: count,
    unknown: count, selectedOwners: count, omittedOwners: count, coverageGaps: count, freshness,
    evidenceFingerprint: nullable(digest), limitations: array(either("TRACE_LOSS", "REFERENCES_CLIPPED", "PARTIAL_COVERAGE")) }),
] };

function ipc(type: RunIpc["type"], fields: Fields) {
  return shape({ apiVersion: { const: "monoatlas.run-ipc/v1" }, type: { const: type },
    ...(type === "HELLO" ? {} : { runId }), ...fields });
}
export const runIpcSchema = { oneOf: [
  ipc("HELLO", { versions: { ...array(positive, 16), minItems: 1 } }),
  ipc("START", { version: { const: 1 }, budgetMs: integer }),
  ipc("READY", { eligible: flag }),
  ipc("CANCEL", { reason: either("user", "timeout", "output-limit", "stdin-failure", "shutdown") }),
  ipc("CANCEL_ACK", { accepted: flag, reason: either("CANCELLED", "COMMIT_STARTED", "NOT_STARTED", "ALREADY_CANCELLED") }),
  ipc("LOSS", { first: positive, last: positive }),
  ipc("EVENT", { event: runEventSchema }),
  ipc("FINAL", { final: runFinalSchema }),
] };

function freezeSchema(schema: unknown): void {
  if (!schema || typeof schema !== "object" || Object.isFrozen(schema)) return;
  Object.freeze(schema);
  for (const value of Object.values(schema)) freezeSchema(value);
}
freezeSchema(runIpcSchema);
