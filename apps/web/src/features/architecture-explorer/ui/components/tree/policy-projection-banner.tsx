import { Cross2Icon } from "@radix-ui/react-icons";

import { PolicyEffectDetails } from "@web/shared/ui/architecture/policy-effect-details.js";

import type { ArchitecturePolicyProjection } from "@repoatlas/analyzer/architecture";
import type { ReactElement } from "react";

const permissions = ["allowed", "forbidden", "conditional", "mixed", "out-of-scope", "unknown", "unsupported"] as const;

export function PolicyProjectionBanner({ projection, onClear }: { projection: ArchitecturePolicyProjection; onClear: () => void }): ReactElement {
  return <section className="policy-projection-banner" aria-label="Policy projection" aria-live="polite">
    <div className="import-projection-summary"><strong>{projection.effects.map((effect) => effect.label).join(", ")}</strong><button type="button" className="import-projection-clear" aria-label="Clear policy projection" onClick={onClear}><Cross2Icon /></button></div>
    <p className="field-hint">Scope: {projection.subject.owner ?? "All owners"}. This shows the architecture contract. Checks have not been run.</p>
    <div className="import-projection-legend" aria-label="Policy permission legend">{permissions.map((permission) => <span className={`policy-status-label status-${permission}`} key={permission}>{permission}</span>)}</div>
    <p className="field-hint">Conditional requires facts from code. Mixed summarizes different constraints below a folder. Presence is separate from permission; optional locations need only exist when used.</p>
    <details className="inspector-disclosure"><summary>Contract and conditions</summary>{projection.effects.map((effect) => <PolicyEffectDetails key={effect.instanceId} effect={effect} />)}</details>
    {projection.hiddenTargets.length > 0 && <details className="inspector-disclosure"><summary>Contract locations outside this tree ({projection.hiddenTargets.length})</summary><p>These are architecture boundaries, not additional seed files. Switch to Architecture contract to explore available locations.</p><ul>{projection.hiddenTargets.map((target) => <li key={`${target.instanceId}:${target.path}`}><code>{target.path}</code></li>)}</ul></details>}
    {projection.limitations.length > 0 && <ul className="import-projection-limitations">{projection.limitations.map((limitation) => <li key={limitation}>{limitation}</li>)}</ul>}
  </section>;
}
