import { InfoCircledIcon } from "@radix-ui/react-icons";
import { IconButton, Tooltip } from "@radix-ui/themes";

import { cx } from "@web/features/architecture-explorer/ui/components/styles.js";
import { ProjectionStatusBadge } from "@web/features/architecture-explorer/ui/components/tree/projection-status.js";
import { policyTargetStatus } from "@web/features/architecture-explorer/ui/model/inspection-projection.js";

import type { ArchitecturePolicyProjection } from "@repoatlas/analyzer/architecture";
import type { ReactElement } from "react";

export function PolicyProjectionBanner({ projection }: { projection: ArchitecturePolicyProjection }): ReactElement {
  const permissions = [...new Set(projection.nodes.map(policyTargetStatus))];
  return <section className={cx("policy-projection-banner projection-legend")} aria-label="Policy projection">
    <span className={cx("visuallyHidden")}>{projection.effects.map((effect) => effect.label).join(", ")} · {projection.subject.owner ?? "All owners"}</span>
    <div className={cx("projection-legend-row")} data-testid="projection-legend-row"><span className={cx("projection-legend-label")}>Policy permissions</span><div className={cx("import-projection-legend")} aria-label="Policy permission legend">{permissions.map((permission) => <ProjectionStatusBadge status={permission} key={permission} />)}</div><Tooltip content="Hover a badge for conditions. Red marks restrictions; dimmed locations are outside this policy." maxWidth="320px"><IconButton type="button" size="1" variant="ghost" color="gray" className={cx("projection-legend-info")} aria-label="About policy permissions"><InfoCircledIcon /></IconButton></Tooltip></div>
    {projection.hiddenTargets.length > 0 && <details className={cx("inspector-disclosure")}><summary>Contract locations outside this tree ({projection.hiddenTargets.length})</summary><p>These are architecture boundaries, not additional seed files. Switch to Architecture contract to explore available locations.</p><ul>{projection.hiddenTargets.map((target) => <li key={`${target.instanceId}:${target.path}`}><code>{target.path}</code></li>)}</ul></details>}
  </section>;
}
