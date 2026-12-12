import { useCallback, useEffect, useRef, useState } from "react";

import type { OperationRun, OperationsRunnerPort, OperationsWorkspace } from "@explorer/features/operations/application/use-cases/operations-runner.types.js";

const lastRunKey = "monoatlas.explorer.operations.last-run.v1";

function readLastRun(): string | null {
  try { return sessionStorage.getItem(lastRunKey); } catch { return null; }
}

function writeLastRun(id: string | null): void {
  try { if (id) sessionStorage.setItem(lastRunKey, id); else sessionStorage.removeItem(lastRunKey); } catch { /* Session storage may be disabled. */ }
}

interface OperationRunControls {
  workspace: OperationsWorkspace | null;
  loadingWorkspace: boolean;
  connectionError: string;
  run: OperationRun | null;
  runError: string;
  submitting: boolean;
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

export function useOperationRun(runner: OperationsRunnerPort): OperationRunControls {
  const [workspace, setWorkspace] = useState<OperationsWorkspace | null>(null);
  const [connectionError, setConnectionError] = useState("");
  const [loadingWorkspace, setLoadingWorkspace] = useState(true);
  const [run, setRun] = useState<OperationRun | null>(null);
  const [runError, setRunError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [downloadError, setDownloadError] = useState("");
  const [downloadBusy, setDownloadBusy] = useState(false);
  const [fullStdout, setFullStdout] = useState<string | null>(null);
  const submissionPending = useRef(false);
  const selectedRun = useRef<string | null>(null);
  const pollingRef = useRef(false);

  useEffect(() => {
    let active = true;
    runner.workspace().then((nextWorkspace) => {
      if (!active) return;
      setWorkspace(nextWorkspace);
      setConnectionError("");
      const lastRun = readLastRun();
      if (lastRun) return runner.status(lastRun).then((status) => {
        if (active) {
          selectedRun.current = status.id;
          setRun(status);
        }
      }).catch(() => { if (active) writeLastRun(null); });
    }).catch((error: unknown) => {
      if (active) setConnectionError(error instanceof Error ? error.message : "Unable to connect to the local runner.");
    }).finally(() => { if (active) setLoadingWorkspace(false); });
    return () => { active = false; };
  }, [runner]);

  const runId = run?.id;
  const refreshRun = useCallback(async () => {
    if (!runId || pollingRef.current) return;
    pollingRef.current = true;
    try {
      const next = await runner.status(runId);
      if (selectedRun.current !== runId) return;
      setRun(next);
      setRunError("");
    } catch (error) {
      setRunError(error instanceof Error ? error.message : "Unable to read the run result.");
    } finally { pollingRef.current = false; }
  }, [runId, runner]);

  const hasActiveRun = run?.state === "queued" || run?.state === "running";
  useEffect(() => {
    if (!hasActiveRun) return;
    const timer = window.setInterval(() => { void refreshRun(); }, 1000);
    return () => window.clearInterval(timer);
  }, [hasActiveRun, refreshRun]);

  const start = useCallback(async (args: string[], stdin?: string) => {
    if (submissionPending.current) return false;
    submissionPending.current = true;
    setSubmitting(true);
    setRunError("");
    setFullStdout(null);
    try {
      const queued = await runner.start(args, stdin);
      selectedRun.current = queued.id;
      writeLastRun(queued.id);
      setRun({ ...queued, args, stdout: "", stderr: "", outputTruncated: { stdout: false, stderr: false } });
      return true;
    } catch (error) {
      setRunError(error instanceof Error ? error.message : "Unable to start this operation.");
      return false;
    } finally { submissionPending.current = false; setSubmitting(false); }
  }, [runner]);

  const cancel = useCallback(async () => {
    if (!run) return;
    try { await runner.cancel(run.id); await refreshRun(); }
    catch (error) { setRunError(error instanceof Error ? error.message : "Unable to cancel the operation."); }
  }, [run, runner, refreshRun]);

  const loadOutput = useCallback(async () => {
    if (!runId) return;
    setDownloadBusy(true);
    try {
      const file = await runner.output(runId, "stdout");
      const output = await file.text();
      if (selectedRun.current === runId) setFullStdout(output);
      setDownloadError("");
    } catch (error) {
      setDownloadError(error instanceof Error ? error.message : "Unable to load the captured output.");
    } finally { setDownloadBusy(false); }
  }, [runId, runner]);

  const downloadOutput = useCallback(async (stream: "stdout" | "stderr") => {
    if (!run) return;
    setDownloadBusy(true);
    setDownloadError("");
    try {
      const file = await runner.output(run.id, stream);
      const url = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = url;
      link.download = `monoatlas-${run.args?.[0] ?? "operation"}-${run.id}-${stream}.txt`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (error) {
      setDownloadError(error instanceof Error ? error.message : "Unable to download the complete output.");
    } finally { setDownloadBusy(false); }
  }, [run, runner]);

  const clearRun = useCallback(() => {
    selectedRun.current = null;
    setRun(null);
    setRunError("");
    setDownloadError("");
    setFullStdout(null);
    writeLastRun(null);
  }, []);

  return {
    workspace, connectionError, loadingWorkspace, run, runError, submitting,
    downloadError, downloadBusy, fullStdout, hasActiveRun, start, cancel,
    loadOutput, downloadOutput, clearRun,
  };
}
