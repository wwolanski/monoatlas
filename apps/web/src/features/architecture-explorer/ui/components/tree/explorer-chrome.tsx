
import { cx } from "@web/features/architecture-explorer/ui/components/styles.js";
import { ImportProjectionBanner } from "@web/features/architecture-explorer/ui/components/tree/import-projection-banner.js";
import { InspectionHeading } from "@web/features/architecture-explorer/ui/components/tree/inspection-heading.js";
import { PolicyProjectionBanner } from "@web/features/architecture-explorer/ui/components/tree/policy-projection-banner.js";

import type { ArchitectureImportProjection, ArchitecturePolicyProjection } from "@monoatlas/analyzer/architecture";
import type { ReactElement } from "react";

export function InspectionBand({ policyProjection, importProjection, onClearPolicy, onClearImports }: {
  policyProjection: ArchitecturePolicyProjection | null;
  importProjection: ArchitectureImportProjection | null;
  onClearPolicy: () => void;
  onClearImports: () => void;
}): ReactElement | null {
  if (!policyProjection && !importProjection) return null;
  return <div className={cx("inspection-band")}>
    {policyProjection && <InspectionHeading label={policyProjection.effects.map((effect) => effect.label).join(", ")} owner={policyProjection.subject.owner} onClear={onClearPolicy} />}
    {importProjection && <InspectionHeading imports label={`Imports from ${importProjection.sourcePath}`} onClear={onClearImports} />}
    {policyProjection && <PolicyProjectionBanner projection={policyProjection} />}
    {importProjection && <ImportProjectionBanner projection={importProjection} />}
  </div>;
}

export function ExplorerFooter({ treeView, showingUnavailableSeed, folders, files, unitCount }: {
  treeView: "project" | "reference"; showingUnavailableSeed: boolean; folders: number; files: number; unitCount: number;
}): ReactElement {
  return <><span><span className={cx("local-indicator")} />{treeView === "project" ? (showingUnavailableSeed ? "Seed unavailable" : "Live preview") : "Architecture contract"}</span>
    {!showingUnavailableSeed && <span>{folders} folders <span className={cx("footer-dot")}>·</span> {files} files
      {unitCount > 0 && <> <span className={cx("footer-dot")}>·</span> {unitCount} business {unitCount === 1 ? "unit" : "units"}</>}</span>}</>;
}

interface ExplorerMessagesProps {
  seedUnavailable: boolean;
  showingUnavailableSeed: boolean;
  projectionError?: string | null;
  hasEntries: boolean;
  treeView: "project" | "reference";
  policyProjectionNotice?: string | null;
  policySelectionAvailable: boolean;
  policySelectionOwnerAvailable: boolean;
  onInspectContract: () => void;
  onDismissPolicyNotice?: () => void;
  onDismissPolicySelection: () => void;
}

export function ExplorerMessages({ seedUnavailable, showingUnavailableSeed, projectionError, hasEntries, treeView,
  policyProjectionNotice, policySelectionAvailable, policySelectionOwnerAvailable, onInspectContract,
  onDismissPolicyNotice, onDismissPolicySelection }: ExplorerMessagesProps): ReactElement {
  return <>
    {showingUnavailableSeed && <div className={cx("seed-unavailable")} data-testid="projection-error" role="status">
      <h3>Seed output unavailable</h3><p>{projectionError}</p>
      <button type="button" onClick={onInspectContract}>Inspect architecture contract</button>
    </div>}
    {projectionError && !seedUnavailable && <p className={cx("projection-error")} data-testid="projection-error" role="alert">{projectionError} {hasEntries && treeView === "project" ? "Showing the last valid seed." : ""}</p>}
    {policyProjectionNotice && <p className={cx("projection-notice")} role="status">{policyProjectionNotice} <button type="button" onClick={onDismissPolicyNotice}>Dismiss</button></p>}
    {policySelectionAvailable && <p className={cx("projection-notice")} role="status">Policy projection closed: {policySelectionOwnerAvailable ? "its subject is no longer available." : "the active feature changed."} <button type="button" onClick={onDismissPolicySelection}>Dismiss</button></p>}
  </>;
}
