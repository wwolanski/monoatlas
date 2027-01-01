import { parseRunTrace, runReasons, type RunEvent, type RunTrace } from "@monoatlas/analyzer/run-events";
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent, type ReactElement } from "react";

import styles from "@web/features/operations/ui/components/run-trace-inspector.module.css";

const emptyEvents: readonly RunEvent[] = [];
const emptyGaps: readonly { from: number; to: number }[] = [];
const maxTraceBytes = 10 * 1024 * 1024;

function filterEvents(source: readonly RunEvent[], seq: string, rule: string, owner: string, applicationId: string, workId: string): RunEvent[] {
  const sequence = Number(seq);
  return source.filter((event) =>
    (!seq || event.seq === sequence)
    && (!rule || event.rule?.toLowerCase().includes(rule.toLowerCase()))
    && (!owner || event.owner?.toLowerCase().includes(owner.toLowerCase()))
    && (!applicationId || event.applicationId?.toLowerCase().includes(applicationId.toLowerCase()))
    && (!workId || event.workId?.toLowerCase().includes(workId.toLowerCase())));
}

function navigateEvents(event: KeyboardEvent<HTMLOListElement>): void {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLLIElement>("li")];
  const current = (event.target as Element).closest("li");
  const index = rows.indexOf(current as HTMLLIElement);
  const next = rows[index + (event.key === "ArrowDown" ? 1 : -1)];
  if (next) {
    event.preventDefault();
    current?.setAttribute("tabindex", "-1");
    next.setAttribute("tabindex", "0");
    next.focus();
  }
}

function EventList({ events, emptyMessage, filterPrefix }: {
  events: readonly RunEvent[]; emptyMessage: string; filterPrefix: string;
}): ReactElement {
  const [seq, setSeq] = useState("");
  const [rule, setRule] = useState("");
  const [owner, setOwner] = useState("");
  const [applicationId, setApplicationId] = useState("");
  const [workId, setWorkId] = useState("");
  const filtered = useMemo(() => filterEvents(events, seq, rule, owner, applicationId, workId),
    [events, seq, rule, owner, applicationId, workId]);

  return <>
    <div className={styles.filters}>
      <label>Sequence <input aria-label={`Filter ${filterPrefix} events by sequence`} inputMode="numeric" value={seq} onChange={(event) => setSeq(event.target.value)} /></label>
      <label>Rule <input aria-label={`Filter ${filterPrefix} events by rule`} value={rule} onChange={(event) => setRule(event.target.value)} /></label>
      <label>Owner <input aria-label={`Filter ${filterPrefix} events by owner`} value={owner} onChange={(event) => setOwner(event.target.value)} /></label>
      <label>Application <input aria-label={`Filter ${filterPrefix} events by application`} value={applicationId} onChange={(event) => setApplicationId(event.target.value)} /></label>
      <label>Work ID <input aria-label={`Filter ${filterPrefix} events by work ID`} value={workId} onChange={(event) => setWorkId(event.target.value)} /></label>
    </div>
    <ol aria-label={`${filterPrefix} events`} className={styles.events} onKeyDown={navigateEvents}>
      {filtered.map((item, index) => <li key={`${item.runId}:${item.seq}`} tabIndex={index === 0 ? 0 : -1}>
        <strong>#{item.seq} {item.type}</strong>
        {[item.command, item.rule, item.owner, item.applicationId, item.workId, item.verdict, item.freshness,
          item.executor ? `Executor reference ${item.executor}` : undefined,
          item.control ? `Control ${item.control}` : undefined,
          item.targetSlice ? `Target scope ${item.targetSlice}` : undefined,
          item.scope ? `Observed scope ${item.scope}` : undefined,
          item.reason, item.reason ? runReasons[item.reason]?.action : undefined, item.from, item.to]
          .filter((value): value is string => typeof value === "string" && value.length > 0)
          .map((value) => ` · ${value}`).join("")}
        {item.bindingIds?.length ? <span> · Bindings: {item.bindingIds.join(", ")}</span> : null}
        {item.originIds?.length ? <span> · Activation origins: {item.originIds.join(", ")}</span> : null}
        {item.evidenceIds?.length ? <span> · Evidence references: {item.evidenceIds.join(", ")}</span> : null}
        {item.gaps?.length ? <span> · Evidence gaps: {item.gaps.join(", ")}</span> : null}
        {item.referencesOmitted ? <span> · Omitted references: {item.referencesOmitted} of {item.referencesTotal ?? "unknown"}</span> : null}
        {item.targetSlice === "paths" ? <span> · Exact file paths are not included in this persisted trace event.</span> : null}
      </li>)}
    </ol>
    {filtered.length === 0 && <p>{emptyMessage}</p>}
  </>;
}

export function RunTraceInspector({ liveEvents = emptyEvents, liveGaps = emptyGaps, liveError = "", liveDrained = false, channel, protocolFault }: {
  liveEvents?: readonly RunEvent[]; liveGaps?: readonly { from: number; to: number }[]; liveError?: string;
  liveDrained?: boolean; channel?: string; protocolFault?: boolean;
}): ReactElement {
  const [trace, setTrace] = useState<RunTrace | null>(null);
  const [traceName, setTraceName] = useState("");
  const [error, setError] = useState("");
  const loadGeneration = useRef(0);
  useEffect(() => () => { loadGeneration.current += 1; }, []);

  const openTrace = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    const generation = ++loadGeneration.current;
    setTrace(null);
    setTraceName("");
    setError("");
    if (file.size > maxTraceBytes) {
      setError("Trace exceeds the 10 MiB local file limit.");
      return;
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (generation !== loadGeneration.current) return;
      const parsed = parseRunTrace(bytes);
      if (!parsed.ok) {
        setError("This file is not a valid MonoAtlas run trace.");
        return;
      }
      setTrace(parsed.value);
      setTraceName(file.name);
    } catch {
      if (generation === loadGeneration.current) setError("Unable to read this trace file.");
    }
  };

  return <>
    {channel && <section aria-label="Live analysis events" className={styles.panel}>
      <h2>Analysis trace</h2>
      <p>Channel: {channel}{liveDrained ? " · event history drained" : " · collecting events"}</p>
      {protocolFault && <p role="alert">The run event protocol reported a fault. Treat the trace as incomplete.</p>}
      {liveError && <p role="status">{liveError}</p>}
      {liveGaps.map((gap) => <p role="status" key={`${gap.from}-${gap.to}`}>History gap. Events {gap.from}–{gap.to} are missing.</p>)}
      <EventList events={liveEvents} filterPrefix="live" emptyMessage="No events are available for these filters." />
    </section>}
    <section aria-label="Offline run trace" className={styles.panel}>
      <h2>Open a saved run trace</h2>
      <p>Inspect a local trace file without connecting to a repository or running commands.</p>
      <label>Choose a trace file <input type="file" accept=".jsonl,.ndjson,.json,application/json,text/plain" onChange={(event) => { void openTrace(event); }} /></label>
      {error && <p role="alert">{error}</p>}
      {trace && <div>
        <h3>Historical trace: {traceName}</h3>
        {trace.truncated && <p role="status">This trace is incomplete. Trailing records may be missing.</p>}
        {trace.gaps.map((gap) => <p role="status" key={`${gap.from}-${gap.to}`}>History gap. Events {gap.from}–{gap.to} are missing.</p>)}
        {trace.final ? <>
          <p>Accepted final outcome: {trace.final.kind === "committed" ? `${trace.final.outcome} · ${trace.final.status}` : `not started · ${trace.final.reason}`}</p>
          <p>The trace contains a validated final record. It describes the historical run.</p>
          {trace.final.kind === "committed" && <p>{trace.final.evidenceFingerprint ? `Evidence ${trace.final.evidenceFingerprint}` : "Evidence fingerprint unavailable"}</p>}
        </> : <p role="status">No final result is retained. This trace cannot establish a fresh pass.</p>}
        <EventList events={trace.events} filterPrefix="saved trace" emptyMessage="No events match these filters." />
      </div>}
    </section>
  </>;
}
