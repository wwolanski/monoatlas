import { Tooltip } from "@radix-ui/themes";

import { cx } from "@web/features/architecture-explorer/ui/components/styles.js";
import { policyTargetExplanation, projectionStatuses } from "@web/features/architecture-explorer/ui/model/inspection-projection.js";
import type { PolicyTarget, ProjectionStatus } from "@web/features/architecture-explorer/ui/model/inspection-projection.types.js";

import type { ArchitecturePolicyProjection } from "@monoatlas/analyzer/architecture";
import type { ReactElement } from "react";

interface ProjectionStatusProps {
  status: ProjectionStatus;
  label?: string;
  target?: PolicyTarget;
  effects?: ArchitecturePolicyProjection["effects"];
  importDetails?: string;
  id?: string;
}

const emptyEffects: ArchitecturePolicyProjection["effects"] = [];

const importDescriptions: Partial<Record<ProjectionStatus, string>> = {
  allowed: "Imports from the selected source may target this location under the architecture's import rules.",
  forbidden: "Dimmed destinations cannot be imported from the selected source.",
  conditional: "Import permission depends on the destination or facts from code. Read the applicable import rules and conditions for this location.",
  partial: "This folder contains destinations with different import permissions. Inspect its child locations for individual directions.",
  unavailable: "The analyzer cannot determine imports from the selected source to this location.",
};

export function ProjectionStatusBadge({ status, label, target, effects = emptyEffects, importDetails, id }: ProjectionStatusProps): ReactElement {
  const info = projectionStatuses[status];
  const explanation = target ? policyTargetExplanation(target, effects) : null;
  const title = importDetails !== undefined ? "Import destinations" : effects.map((effect) => effect.label).join(", ");
  const description = importDetails !== undefined ? importDescriptions[status] ?? info.description : info.description;
  return <Tooltip side="left" delayDuration={200} maxWidth="400px" content={<div className={cx("projection-status-tooltip")} data-testid="projection-status-tooltip">
    <strong>{title ? `${title} · ` : ""}{info.label}</strong>
    <p>{description}</p>
    {explanation?.reasons.map((reason) => <p key={reason}>{reason}</p>)}
    {explanation && explanation.differences.length > 0 && <ul>{explanation.differences.map((difference) => <li key={difference}>{difference}</li>)}</ul>}
    {explanation && explanation.conditions.length > 0 && <><strong>Conditions in code</strong><ul>{explanation.conditions.map((condition) => <li key={condition}>{condition}</li>)}</ul></>}
    {importDetails && <p>{importDetails}</p>}
    {target && <p className={cx("projection-status-footnote")}>Architecture intent. Execution results are shown in Checks.</p>}
  </div>}><span id={id} tabIndex={0} className={cx(`policy-status-label status-${status}`)} data-policy-status={status} aria-label={`${title ? `${title}: ` : ""}${info.label}`}>{label ?? info.label}</span></Tooltip>;
}
