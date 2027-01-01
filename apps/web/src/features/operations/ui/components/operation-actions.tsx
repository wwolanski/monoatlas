import { PlayIcon, StopIcon } from "@radix-ui/react-icons";
import { AlertDialog, Button, Skeleton, Spinner } from "@radix-ui/themes";

import styles from "@web/features/operations/ui/components/operations-page.module.css";
import type { useOperationRun } from "@web/features/operations/ui/hooks/use-operation-run.js";

import type { ReactElement, RefObject } from "react";
type RunState = ReturnType<typeof useOperationRun>;
export function OperationActions({ workspace, loadingWorkspace, run, hasActiveRun, submitting, hasRequiredValues, hasRequiredOptions, usesStdin, seedInput, begin, runButton, requiresReview, cancelling, cancel }: {
  workspace: RunState["workspace"]; loadingWorkspace: boolean; run: RunState["run"]; hasActiveRun: boolean; submitting: boolean; hasRequiredValues: boolean; hasRequiredOptions: boolean; usesStdin: boolean; seedInput: string | null; begin: () => void; runButton: RefObject<HTMLButtonElement | null>; requiresReview: boolean; cancelling: boolean; cancel: RunState["cancel"];
}): ReactElement {
  return <div className={styles.actions}>
          {loadingWorkspace && <Skeleton width="155px" height="36px" />}
          {workspace && <button ref={runButton} type="button" className={styles.runButton} disabled={loadingWorkspace || hasActiveRun || submitting || !hasRequiredValues || !hasRequiredOptions || (usesStdin && !seedInput)} onClick={begin}>
            <Spinner loading={submitting} size="1"><PlayIcon aria-hidden="true" /></Spinner>{requiresReview ? "Review and run" : "Run operation"}
          </button>}
          {workspace && (!hasRequiredValues || !hasRequiredOptions || (usesStdin && !seedInput)) ? <span className={styles.fieldHelp}>Complete the required inputs to run this command.</span> : null}
          {!workspace && !loadingWorkspace && <details className={styles.connectGuide}>
        <summary>Connect a local repository</summary>
        <p>In your MonoAtlas checkout, build the app and start its local server with the path to your repository. Open the address printed in the terminal.</p>
        <pre><code>{"npm run build:web\nnpm run workspace:web -- --root /path/to/repository"}</code></pre>
      </details>}
          {hasActiveRun && <button type="button" className={styles.subtleButton} disabled={cancelling || Boolean(run?.cancellation)} onClick={() => { void cancel(); }}><StopIcon aria-hidden="true" />Cancel running task</button>}
        </div>;
}

export function OperationConfirmations({ confirming, setConfirming, confirmingRoutePlan, setConfirmingRoutePlan, workspace, preview, routePlanPreview, runError, execute, runRoutePlan, submitting }: {
  confirming: boolean; setConfirming: (value: boolean) => void; confirmingRoutePlan: boolean; setConfirmingRoutePlan: (value: boolean) => void; workspace: RunState["workspace"]; preview: string; routePlanPreview: string; runError: string; execute: () => Promise<void>; runRoutePlan: () => Promise<void>; submitting: boolean;
}): ReactElement {
  return <>
      <AlertDialog.Root open={confirming} onOpenChange={setConfirming}>
        <AlertDialog.Content maxWidth="460px" className={styles.confirmDialog}>
          <AlertDialog.Title>Review before running</AlertDialog.Title>
          <AlertDialog.Description>This operation can write to the selected repository. Review the command and destination before starting it.</AlertDialog.Description>
          <p>{workspace?.root}</p><pre className={styles.previewCode}><code>{preview}</code></pre>
          {runError && <p role="alert">{runError}</p>}
          <div className={styles.confirmActions}>
            <AlertDialog.Cancel><Button variant="soft" color="gray">Go back</Button></AlertDialog.Cancel>
            <Button onClick={() => { void execute(); }} loading={submitting}><PlayIcon />Confirm and run</Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Root>
      <AlertDialog.Root open={confirmingRoutePlan} onOpenChange={setConfirmingRoutePlan}>
        <AlertDialog.Content maxWidth="500px" className={styles.confirmDialog}>
          <AlertDialog.Title>Create a Fastify route review plan</AlertDialog.Title>
          <AlertDialog.Description>This saves a plan document for the selected proposals. It does not update the repository configuration.</AlertDialog.Description>
          <p>{workspace?.root}</p>
          <pre className={styles.previewCode}><code>{routePlanPreview}</code></pre>
          <div className={styles.confirmActions}>
            <AlertDialog.Cancel><Button variant="soft" color="gray">Go back</Button></AlertDialog.Cancel>
            <Button onClick={() => { void runRoutePlan(); }} loading={submitting}><PlayIcon />Create plan</Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Root>
  </>;
}
