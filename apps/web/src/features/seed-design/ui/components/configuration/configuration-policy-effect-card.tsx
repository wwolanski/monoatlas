import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { parameterLabel, readableValue } from "@web/shared/ui/architecture/model/policy-effect-presentation.js";

import type { ResolvedPolicyEffect } from "@repoatlas/analyzer/architecture";
import type { ReactElement, ReactNode } from "react";

const CONTRIBUTION_LABELS = { establishment: "Defines policy", parameterization: "Configures policy", target: "Sets scope" };

export function ConfigurationPolicyEffectCard({ effect, decisionId, children }: { effect: ResolvedPolicyEffect; decisionId: string; children?: ReactNode }): ReactElement {
  const origins = [...new Map(effect.origins.map((origin) => [JSON.stringify([origin.parameter, origin.decision.id, origin.decision.owner]), origin])).values()];
  const relationship = [...new Set(effect.origins.filter((origin) => origin.decision.id === decisionId).map((origin) => CONTRIBUTION_LABELS[origin.purpose]))].join(" · ");
  const locations = effect.locations.filter((location) => location.permission !== "out-of-scope" || location.presence !== "out-of-scope");

  return <article className="configuration-policy-effect-card" aria-label={effect.label}>
    <span className="configuration-policy-relationship">{relationship}</span>
    <h4>{effect.label}</h4>
    <p>{effect.description}</p>
    {children}
    <details className="configuration-policy-disclosure">
      <summary>Inputs & conditions</summary>
      <div className="configuration-policy-disclosure-body">
        <h5>Depends on</h5>
        <dl>{origins.map((origin) => <div key={JSON.stringify([origin.parameter, origin.decision.id, origin.decision.owner])}>
          <dt>{catalog.decisions[origin.decision.id]?.label ?? origin.decision.id}</dt>
          <dd>{readableValue(origin.parameter, origin.decision.value, origin.decision.id)}<span className="configuration-policy-input-source">{[...new Set(effect.origins.filter((entry) => entry.parameter === origin.parameter && entry.decision.id === origin.decision.id && entry.decision.owner === origin.decision.owner).map((entry) => CONTRIBUTION_LABELS[entry.purpose]))].join(" · ")}</span><span className="configuration-policy-input-source">{origin.decision.scope === "repository" ? "Repository" : origin.decision.owner} · {origin.decision.source}{origin.decision.preset ? ` · ${origin.decision.preset.preset} v${origin.decision.preset.version}` : ""}</span></dd>
        </div>)}</dl>
        {effect.unresolvedInputs.length > 0 && <div><h5>Evaluated at each location</h5><ul>{effect.unresolvedInputs.map((input) => <li key={input.parameter}>{parameterLabel(input.parameter)}</li>)}</ul></div>}
        {effect.conditions.length > 0 && <div><h5>Conditions</h5><ul>{effect.conditions.map((condition) => <li key={condition.id}>{condition.description}</li>)}</ul></div>}
        {effect.projection.support === "unsupported" && <p>{effect.projection.reason}</p>}
        {locations.length > 0 && <details className="configuration-policy-locations"><summary>Affected locations ({locations.length})</summary><ul>{locations.map((location) => <li key={location.path}><code>{location.path}</code><span>{location.permission} · presence: {location.presence}</span><p>{location.reason}</p>{location.conditions.map((condition) => <p key={condition.id}>{condition.description}</p>)}</li>)}</ul></details>}
        <p>All applicable policy effects combine at each location.</p>
      </div>
    </details>
  </article>;
}
