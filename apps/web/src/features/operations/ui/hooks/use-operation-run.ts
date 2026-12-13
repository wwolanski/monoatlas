import { useCallback, useEffect, useRef, useState } from "react";

import type { OperationHistory, OperationRun, OperationsRunnerPort, OperationsWorkspace } from "@web/features/operations/application/use-cases/operations-runner.types.js";

interface OperationRunControls extends OperationHistory {
  workspace: OperationsWorkspace | null;
  loadingWorkspace: boolean;
  connectionError: string;
  run: OperationRun | null;
  runError: string;
  eventError: string;
  submitting: boolean;
  cancelling: boolean;
  downloadError: string;
  downloadBusy: boolean;
  fullStdout: string | null;
  hasActiveRun: boolean;
  start: (args: string[], stdin?: string) => Promise<boolean>;
  cancel: () => Promise<void>;
  loadOutput: () => Promise<void>;
  downloadOutput: (stream: "stdout" | "stderr") => Promise<void>;
  clearRun: () => void;
}

const emptyHistory: OperationHistory = { events: [], gaps: [], eventsDrained: false };

function message(error: unknown): string {
  return error instanceof Error ? error.message : "The local runner is unavailable.";
}

function active(run: Pick<OperationRun, "state"> | null): boolean {
  return run?.state === "queued" || run?.state === "running";
}

export function useOperationRun(runner: OperationsRunnerPort): OperationRunControls {
  const [workspace, setWorkspace] = useState<OperationsWorkspace | null>(null);
  const [connectionError, setConnectionError] = useState("");
  const [loadedRunner, setLoadedRunner] = useState<OperationsRunnerPort | null>(null);
  const [retainedRun, setRun] = useState<OperationRun | null>(null);
  const loadingWorkspace = loadedRunner !== runner;
  const run = loadingWorkspace ? null : retainedRun;
  const [runError, setRunError] = useState("");
  const [history, setHistory] = useState(emptyHistory);
  const [eventError, setEventError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [cancelRequested, setCancelRequested] = useState(false);
  const [downloadError, setDownloadError] = useState("");
  const [downloadBusy, setDownloadBusy] = useState(false);
  const [fullStdout, setFullStdout] = useState<string | null>(null);
  const selection = useRef<AbortController | null>(null);
  const pending = useRef(false);

  const clearResult = useCallback(() => {
    pending.current = false;
    setSubmitting(false);
    setRun(null);
    setRunError("");
    setHistory(emptyHistory);
    setEventError("");
    setCancelRequested(false);
    setDownloadError("");
    setDownloadBusy(false);
    setFullStdout(null);
  }, []);

  const reset = useCallback(() => {
    selection.current?.abort();
    selection.current = new AbortController();
    clearResult();
    return selection.current.signal;
  }, [clearResult]);

  useEffect(() => {
    selection.current = new AbortController();
    const { signal } = selection.current;
    runner.workspace().then(async next => {
      if (signal.aborted) return;
      clearResult();
      setConnectionError("");
      setWorkspace(next);
      try {
        const previous = await runner.restore(signal);
        if (!signal.aborted) setRun(previous);
      } catch (error) {
        if (!signal.aborted) setRunError(message(error));
      }
    }).catch((error: unknown) => {
      if (signal.aborted) return;
      clearResult();
      setWorkspace(null);
      setConnectionError(message(error));
    }).finally(() => { if (!signal.aborted) setLoadedRunner(runner); });
    return () => selection.current?.abort();
  }, [runner, clearResult]);

  // Status ETags and the progress cursor are independent, including after process exit.
  const runId = run?.id;
  useEffect(() => {
    const signal = selection.current?.signal;
    if (!runId || !signal) return;
    async function observe(id: string, selected: AbortSignal) {
      try {
        for await (const rows of runner.history(id, selected)) {
          if (selected.aborted) return;
          setHistory(rows);
        }
      } catch (error) {
        if (!selected.aborted) setEventError(`Incomplete event history. ${message(error)}`);
      }
    }
    void observe(runId, signal);
  }, [runId, runner]);

  const hasActiveRun = active(run);
  useEffect(() => {
    const signal = selection.current?.signal;
    if (!runId || !hasActiveRun || !signal) return;
    let timer: number;
    const poll = async () => {
      if (signal.aborted) return;
      try {
        const next = await runner.status(runId, signal);
        if (signal.aborted) return;
        setRun(next);
        if (active(next)) timer = window.setTimeout(() => { void poll(); }, 1000);
      } catch (error) {
        if (!signal.aborted) setRunError(`Status unavailable. Reload to reconnect. ${message(error)}`);
      }
    };
    void poll();
    return () => window.clearTimeout(timer);
  }, [hasActiveRun, runId, runner]);

  const start = useCallback(async (args: string[], stdin?: string) => {
    if (pending.current || hasActiveRun || loadingWorkspace) return false;
    const signal = reset();
    pending.current = true;
    setSubmitting(true);
    try {
      const queued = await runner.start(args, stdin, signal);
      if (signal.aborted) return false;
      const next = active(queued)
        ? { ...queued, args, stdout: "", stderr: "", outputTruncated: { stdout: false, stderr: false } }
        : await runner.status(queued.id, signal);
      if (signal.aborted) return false;
      setRun(next);
      return true;
    } catch (error) {
      if (!signal.aborted) setRunError(message(error));
      return false;
    } finally {
      if (!signal.aborted) {
        pending.current = false;
        setSubmitting(false);
      }
    }
  }, [runner, hasActiveRun, loadingWorkspace, reset]);

  const cancelling = hasActiveRun && (cancelRequested || Boolean(run?.cancellation)) && run?.cancellation?.acknowledgement?.accepted !== false;
  const cancel = useCallback(async () => {
    const signal = selection.current?.signal;
    if (!runId || !hasActiveRun || cancelling || !signal || signal.aborted) return;
    setCancelRequested(true);
    try { await runner.cancel(runId); }
    catch (error) {
      if (!signal.aborted) {
        setCancelRequested(false);
        setRunError(message(error));
      }
    }
  }, [runId, hasActiveRun, cancelling, runner]);

  const output = useCallback(async (stream: "stdout" | "stderr", inspect: boolean) => {
    const signal = selection.current?.signal;
    if (!run || !signal || signal.aborted) return;
    setDownloadBusy(true);
    setDownloadError("");
    try {
      const file = await runner.output(run.id, stream, signal);
      if (signal.aborted) return;
      if (inspect) {
        const capture = run.outputDownloads?.stdout;
        if (!capture?.complete || capture.bytes !== file.size) throw new Error("The captured report is incomplete.");
        const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
        if (!signal.aborted) setFullStdout(text);
        return;
      }
      const url = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = url;
      link.download = `monoatlas-${run.args?.[0] ?? "operation"}-${run.id}-${stream}.txt`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (error) {
      if (!signal.aborted) setDownloadError(message(error));
    } finally { if (!signal.aborted) setDownloadBusy(false); }
  }, [run, runner]);

  const clearRun = useCallback(() => {
    reset();
    runner.forget();
  }, [reset, runner]);

  return {
    workspace: loadingWorkspace ? null : workspace, connectionError, loadingWorkspace, run, runError, submitting, cancelling,
    ...history, eventError, downloadError, downloadBusy, fullStdout, hasActiveRun, start, cancel,
    loadOutput: () => output("stdout", true), downloadOutput: stream => output(stream, false), clearRun,
  };
}
