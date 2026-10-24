import { ProjectionStatusBadge } from "@web/features/architecture-explorer/ui/components/tree/projection-status.js";

import type { ArchitectureImportProjection } from "@repoatlas/analyzer/architecture";
import type { ReactElement } from "react";

export function ImportProjectionBanner({ projection }: { projection: ArchitectureImportProjection }): ReactElement {
  const statuses = [...new Set(projection.targets.map((target) => target.status))];
  return <section className="import-projection-banner projection-legend" aria-label="Import direction highlights">
    <span className="sr-only">Imports from {projection.sourcePath}</span>
    <div className="projection-legend-row"><span>Import destinations</span><div className="import-projection-legend" aria-label="Import status legend">
      {statuses.map((status) => <ProjectionStatusBadge key={status} status={status} importDetails="" />)}
    </div></div>
    <p className="field-hint">{projection.available ? "Dimmed destinations are blocked. Hover a badge for the import rules and conditions." : "The analyzer cannot determine import directions from this folder."}</p>
  </section>;
}
