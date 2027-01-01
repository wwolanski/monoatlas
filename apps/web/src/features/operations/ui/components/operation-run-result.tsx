import { DownloadIcon } from "@radix-ui/react-icons";
import { Button } from "@radix-ui/themes";

import { InlineNotice } from "@web/shared/ui/components/inline-notice.js";

import { OperationResultPreview } from "@web/features/operations/ui/components/operation-result-preview.js";
import styles from "@web/features/operations/ui/components/operations-page.module.css";
import type { useOperationRun } from "@web/features/operations/ui/hooks/use-operation-run.js";
import { TestingReportDetails } from "@web/features/test-system/index.js";
import type { normalizeTestingReport } from "@web/features/test-system/index.js";

import type { ReactElement, RefObject } from "react";

type RunState = ReturnType<typeof useOperationRun>;

function RunSummary({ run, analysisFinal }: { run: NonNullable<RunState["run"]>; analysisFinal: NonNullable<NonNullable<RunState["run"]>["analysis"]>["final"] }): ReactElement {
  return <>
        <div className={styles.runHeading}><h2>Latest run</h2><span role="status" className={styles.runStatus} data-state={run.state} data-failed={run.state === "completed" && run.exitCode !== 0}>{run.state}{run.state === "completed" && typeof run.exitCode === "number" ? ` · exit ${run.exitCode}` : ""}</span></div>
        {run.cancellationReason && <p className={styles.fieldHelp}>{run.cancellationReason}</p>}
        {run.args && <p className={styles.runSummary}>Command: <code>{run.args.join(" ")}</code></p>}
        <div className={styles.runSummary}>{run.startedAt ? `Started ${new Date(run.startedAt).toLocaleString()}` : ""}{run.finishedAt ? ` · Finished ${new Date(run.finishedAt).toLocaleString()}` : ""}{run.signal ? ` · signal ${run.signal}` : ""}</div>
        {run.cancellation && <p className={styles.fieldHelp}>Cancellation: {run.cancellation.cause}
          {run.cancellation.acknowledgement ? ` · ${run.cancellation.acknowledgement.accepted ? "accepted" : "rejected"}: ${run.cancellation.acknowledgement.reason}` : " · no acknowledgement"}
          {run.cancellation.forced ? " · forced close" : ""}{run.cancellation.cleanup ? ` · cleanup ${run.cancellation.cleanup}` : ""}</p>}
        {run.cleanup === "residual" && <p role="alert">Some processes may still be running. Check them before restarting the workspace.</p>}
        {run.analysis?.final && <section className={styles.runSummary} aria-label="Analysis result">
          <h3>Analysis result</h3>
          <p>The local runner retained a validated final summary.</p>
          <p>Outcome: {run.analysis.final.kind === "committed" ? `${run.analysis.final.outcome} · ${run.analysis.final.status}` : `not started · ${run.analysis.final.reason}`}
            {run.analysis.final.kind === "committed" ? ` · ${run.analysis.final.status === "partial" ? "partial · not a pass" : run.analysis.final.ok ? "reported ok" : "not ok"}` : ""}</p>
          {run.analysis.final.kind === "committed" && <p>Coverage gaps: {run.analysis.final.coverageGaps ?? "unknown"} · Freshness: {run.analysis.final.freshness}
            {run.analysis.final.evidenceFingerprint ? ` · Evidence: ${run.analysis.final.evidenceFingerprint}` : " · Evidence fingerprint unavailable"}</p>}
          {run.analysis.final.kind === "committed" && <p>Unknown findings: {run.analysis.final.unknown ?? "unknown"} · Selected owners: {run.analysis.final.selectedOwners ?? "unknown"} · Omitted owners: {run.analysis.final.omittedOwners ?? "unknown"}</p>}
          {run.analysis.final.kind === "committed" && run.analysis.final.limitations.map((limitation) => <p key={limitation}>{limitation}</p>)}
        </section>}
        {run.analysis?.channel === "interrupted" && (!analysisFinal || analysisFinal.kind !== "committed" || !analysisFinal.evidenceFingerprint)
          && <p role="status">Analysis history was interrupted. The verdict, coverage or evidence may be unavailable.</p>}
        {run.analysis?.channel === "interrupted" && !analysisFinal?.kind && <p role="status">No evidence fingerprint was retained for this interrupted run.</p>}
  </>;
}

export function OperationRunResult({ run, resultPanel, analysisFinal, cancelling, canInspectReport, fullStdout, testingInspection, traceEligible, hasActiveRun, downloadBusy, downloadOutput, loadOutput, downloadError, savedRoutePlan, openPlan, clearAndFocus }: {
  run: NonNullable<RunState["run"]>; resultPanel: RefObject<HTMLElement | null>; analysisFinal: NonNullable<NonNullable<RunState["run"]>["analysis"]>["final"];
  cancelling: boolean; canInspectReport: boolean; fullStdout: string | null; testingInspection: ReturnType<typeof normalizeTestingReport> | null;
  traceEligible: boolean; hasActiveRun: boolean; downloadBusy: boolean; downloadOutput: RunState["downloadOutput"]; loadOutput: RunState["loadOutput"]; downloadError: string; savedRoutePlan: string | null; openPlan: (path: string) => void; clearAndFocus: () => void;
}): ReactElement {
  return <section ref={resultPanel} tabIndex={-1} className={styles.runPanel} aria-label="Operation result">
        <RunSummary run={run} analysisFinal={analysisFinal} />
        {cancelling && <p role="status">Waiting for cancellation acknowledgement and cleanup.</p>}
        {run.state === "completed" && run.stdout && canInspectReport && <OperationResultPreview stdout={fullStdout ?? run.stdout}
          truncated={run.outputDownloads?.stdout.complete === false || (fullStdout === null && run.outputTruncated.stdout)}
          {...(run.analysis?.final?.kind === "committed" ? {
            expectedVersion: run.analysis.final.reportVersion,
            expectedFingerprint: run.analysis.final.evidenceFingerprint,
            expectedCommand: run.analysis.final.command,
          } : {})} />}
        {testingInspection && <section className={styles.runSummary} aria-label="Testing inspection details">
          <h3>Suite selection, evidence and budget</h3>
          <p>Inspection describes configured checks and recorded facts. It does not execute tests or prove that a new budget recommendation is safe.</p>
          <TestingReportDetails report={testingInspection} />
        </section>}
        {run.state === "completed" && traceEligible && analysisFinal?.kind === "committed" && !canInspectReport
          && <p role="status">Full report inspection is unavailable because its command or evidence fingerprint is missing or does not match the retained result.</p>}
        {run.state === "completed" && traceEligible && run.analysis && !analysisFinal && run.stdout
          && <p role="status">Full report inspection is unavailable because no validated final result was retained.</p>}
        {run.outputTruncated.stdout && <p className={styles.fieldHelp}>{run.outputDownloads?.stdout.complete === false
          ? "Output exceeded the local capture limit. Use the CLI output file option to save a larger report."
          : "Showing the last 128 KiB. Download the full output or open its structured result."}</p>}
        <div className={styles.stream}>
          <div className={styles.streamLabel}><span>Standard output</span><Button size="1" variant="ghost" disabled={hasActiveRun || downloadBusy} onClick={() => { void downloadOutput("stdout"); }}><DownloadIcon />{run.outputDownloads?.stdout.complete === false ? "Download captured output" : "Download full output"}</Button></div>
          {run.stdout ? <details key={run.id} className={styles.rawOutput} open={hasActiveRun || !/^[{[]/.test(run.stdout.trimStart())}>
            <summary>Raw output</summary><pre className={styles.output}><code>{run.stdout}</code></pre>
          </details> : <p className={styles.fieldHelp}>No standard output.</p>}
          {!hasActiveRun && canInspectReport && run.outputTruncated.stdout && run.outputDownloads?.stdout.complete !== false && fullStdout === null && <Button size="1" variant="soft" disabled={downloadBusy} onClick={() => { void loadOutput(); }}>Inspect full JSON</Button>}
        </div>
        {(run.stderr || run.outputTruncated.stderr) && <div className={styles.stream}>
          <div className={styles.streamLabel}><span>Errors and diagnostics</span><Button size="1" variant="ghost" disabled={hasActiveRun || downloadBusy} onClick={() => { void downloadOutput("stderr"); }}><DownloadIcon />{run.outputDownloads?.stderr.complete === false ? "Download captured errors" : "Download full errors"}</Button></div>
          <pre className={styles.output}><code>{run.stderr}</code></pre>
          {run.outputTruncated.stderr && <p className={styles.fieldHelp}>Showing the last 128 KiB of diagnostic output.</p>}
        </div>}
        {downloadError && <InlineNotice tone="error">{downloadError}</InlineNotice>}
        {savedRoutePlan && <div className={styles.actions}>
          <p className={styles.fieldHelp}>Saved review plan: <code>{savedRoutePlan}</code>. Inspect it, then use Apply when you are ready.</p>
          <Button size="1" variant="soft" onClick={() => openPlan(savedRoutePlan)}>Open apply operation</Button>
        </div>}
        {!hasActiveRun && <div className={styles.actions}><Button size="1" variant="soft" onClick={clearAndFocus}>Clear run</Button></div>}
      </section>;
}
