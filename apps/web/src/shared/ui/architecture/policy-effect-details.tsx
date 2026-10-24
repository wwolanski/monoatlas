import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";

import type { ResolvedPolicyEffect } from "@repoatlas/analyzer/architecture";
import type { ReactElement } from "react";

export function PolicyEffectDetails({ effect, compact = false }: { effect: ResolvedPolicyEffect; compact?: boolean }): ReactElement {
  const origins = [...new Map(effect.origins.map((origin) => [JSON.stringify(origin), origin])).values()];
  const assessments = [...new Map(effect.locations.filter((location) => location.permission !== "out-of-scope" || location.presence !== "out-of-scope").map((location) => [JSON.stringify([location.permission, location.presence, location.reason, location.conditions]), location])).values()];
  return <div className="policy-effect-details">
    <h5>{effect.label}</h5>
    <p>{effect.description}</p>
    <p className="field-hint">Scope: {effect.scope} · {effect.owner}</p>
    {effect.projection.support === "unsupported" && <p className="field-hint">Spatial projection unavailable: {effect.projection.reason}</p>}
    <dl className="policy-effect-parameters">{Object.entries(effect.parameters).map(([parameter, value]) => <div key={parameter}><dt>{parameter}</dt><dd>{value ?? "Unknown"}</dd></div>)}</dl>
    {effect.conditions.length > 0 && <ul className="policy-effect-conditions">{effect.conditions.map((condition) => <li key={condition.id}>{condition.description}</li>)}</ul>}
    {!compact && assessments.length > 0 && <details><summary>Resolved place conditions</summary><ul>{assessments.map((assessment) => <li key={JSON.stringify([assessment.permission, assessment.presence, assessment.reason, assessment.conditions])}><strong>{assessment.permission}</strong> · presence: {assessment.presence}. {assessment.reason}<ul>{assessment.conditions.map((condition) => <li key={condition.id}>{condition.description}</li>)}</ul></li>)}</ul></details>}
    <details className="policy-effect-origins"><summary>Why this applies</summary><ul>{origins.map((origin) => <li key={JSON.stringify(origin)}>{catalog.decisions[origin.decision.id]?.label ?? origin.decision.id}: {origin.decision.value} · {origin.purpose} of {origin.parameter} · {origin.decision.scope}: {origin.decision.owner} · source: {origin.decision.source}{origin.decision.preset ? ` (${origin.decision.preset.preset}@${origin.decision.preset.version})` : ""}</li>)}</ul></details>
    <ul className="policy-effect-checks">{effect.checks.map((check) => <li key={check.rule}><code>{check.rule}</code>: {check.limitations}</li>)}</ul>
    <p className="field-hint">Constraints combine with other applicable effects. Execution has not been established by this projection.</p>
  </div>;
}
