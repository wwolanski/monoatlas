import type { ChildProcess } from "node:child_process";

import { parseRunIpc } from "@monoatlas/analyzer/run-events";

import type { ProcessSupervisor } from "./process-supervisor.ts";
import type { CancelCause, RunRecord } from "./run-manager.types.ts";

const VERSION = "monoatlas.run-ipc/v1";

export function attachChannel(run: RunRecord, child: ChildProcess, supervisor: ProcessSupervisor, deadline: number) {
  const { events, id: runId } = run;
  let started = false;
  let ready = false;
  let closed = false;
  const change = () => { run.statusRevision += 1; };
  const disconnect = () => {
    if (child.connected) child.disconnect();
  };
  const fallback = () => {
    if (events.channel !== "negotiating") return;
    events.ready(false);
    change();
    if (!supervisor.active) disconnect();
  };
  const negotiation = setTimeout(fallback, 1000);

  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(negotiation);
    child.off("message", receive);
    child.off("disconnect", close);
    const previous = events.channel;
    events.seal();
    if (events.channel !== previous) change();
  };

  function send(frame: object): void {
    if (!child.connected) return;
    try {
      child.send(frame, (error) => { if (error) close(); });
    } catch {
      close();
    }
  }

  function receive(message: unknown): void {
    if (supervisor.receive(message, send) || events.channel === "unavailable") return;
    const parsed = parseRunIpc(message);
    if (!parsed.ok) {
      if (events.channel === "negotiating") fallback();
      else {
        events.corrupt();
        change();
      }
      return;
    }
    const frame = parsed.value;
    if (frame.type === "HELLO") {
      if (started || events.channel !== "negotiating") return;
      if (!frame.versions.includes(1)) {
        fallback();
        return;
      }
      started = true;
      send({ apiVersion: VERSION, type: "START", runId, version: 1, budgetMs: Math.max(1, Math.floor(deadline - performance.now())) });
      return;
    }
    if (!started || frame.runId !== runId) {
      events.corrupt();
      change();
      return;
    }
    if (frame.type === "READY" && events.channel === "negotiating") {
      clearTimeout(negotiation);
      ready = frame.eligible;
      events.ready(ready);
      if (!ready && !supervisor.active) disconnect();
      change();
      return;
    }
    const previous = events.summary();
    if (!ready) {
      events.corrupt();
    } else if (frame.type === "CANCEL_ACK" && run.cancellation && !run.cancellation.acknowledgement) {
      run.cancellation.acknowledgement = { accepted: frame.accepted, reason: frame.reason };
      change();
    } else if (frame.type === "EVENT") {
      events.accept(frame.event);
    } else if (frame.type === "LOSS") {
      events.lose(frame.first, frame.last);
    } else if (frame.type === "FINAL") {
      events.finish(frame.final);
    } else if (frame.type !== "CANCEL_ACK") {
      events.corrupt();
    }
    if (events.channel !== previous.channel || events.summary().protocolFault !== previous.protocolFault) change();
  }

  child.on("message", receive);
  child.once("disconnect", close);
  return {
    close,
    cancel(reason: CancelCause): boolean {
      if (closed || !ready || !child.connected) return false;
      send({ apiVersion: VERSION, type: "CANCEL", runId, reason });
      return !closed;
    },
  };
}
