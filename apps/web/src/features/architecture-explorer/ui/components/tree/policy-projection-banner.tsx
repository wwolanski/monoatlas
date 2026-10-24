import { ProjectionStatusBadge } from "@web/features/architecture-explorer/ui/components/tree/projection-status.js";
import { policyTargetStatus } from "@web/features/architecture-explorer/ui/model/inspection-projection.js";

import type { ArchitecturePolicyProjection } from "@repoatlas/analyzer/architecture";
import type { ReactElement } from "react";

export function PolicyProjectionBanner({ projection }: { projection: ArchitecturePolicyProjection }): ReactElement {
  const permissions = [...new Set(projection.nodes.map(policyTargetStatus))];
  return <section className="policy-projection-banner projection-legend" aria-label="Policy projection">
    <span className="sr-only">{projection.effects.map((effect) => effect.label).join(", ")} · {projection.subject.owner ?? "All owners"}</span>
    <div className="projection-legend-row"><span>Policy permissions</span><div className="import-projection-legend" aria-label="Policy permission legend">{permissions.map((permission) => <ProjectionStatusBadge status={permission} key={permission} />)}</div></div>
    <p className="field-hint">Hover a badge for conditions. Red marks restrictions; dimmed locations are outside this policy.</p>
    {projection.hiddenTargets.length > 0 && <details className="inspector-disclosure"><summary>Contract locations outside this tree ({projection.hiddenTargets.length})</summary><p>These are architecture boundaries, not additional seed files. Switch to Architecture contract to explore available locations.</p><ul>{projection.hiddenTargets.map((target) => <li key={`${target.instanceId}:${target.path}`}><code>{target.path}</code></li>)}</ul></details>}
  </section>;
}
