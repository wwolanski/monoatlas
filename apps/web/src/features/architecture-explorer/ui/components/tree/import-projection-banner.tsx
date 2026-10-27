import { InfoCircledIcon } from "@radix-ui/react-icons";
import { IconButton, Tooltip } from "@radix-ui/themes";

import { cx } from "@web/features/architecture-explorer/ui/components/styles.js";
import { ProjectionStatusBadge } from "@web/features/architecture-explorer/ui/components/tree/projection-status.js";

import type { ArchitectureImportProjection } from "@repoatlas/analyzer/architecture";
import type { ReactElement } from "react";

export function ImportProjectionBanner({ projection }: { projection: ArchitectureImportProjection }): ReactElement {
  const statuses = [...new Set(projection.targets.map((target) => target.status))];
  return <section className={cx("import-projection-banner projection-legend")} aria-label="Import direction highlights">
    <span className={cx("visuallyHidden")}>Imports from {projection.sourcePath}</span>
    <div className={cx("projection-legend-row")} data-testid="projection-legend-row"><span className={cx("projection-legend-label")}>Import destinations</span><div className={cx("import-projection-legend")} aria-label="Import status legend">
      {statuses.map((status) => <ProjectionStatusBadge key={status} status={status} importDetails="" />)}
    </div><Tooltip content={projection.available ? "Dimmed destinations are blocked. Hover a badge for the import rules and conditions." : "The analyzer cannot determine import directions from this folder."} maxWidth="320px"><IconButton type="button" size="1" variant="ghost" color="gray" className={cx("projection-legend-info")} aria-label="About import highlights"><InfoCircledIcon /></IconButton></Tooltip></div>
  </section>;
}
