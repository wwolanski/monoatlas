import { catalog } from "@explorer/shared/ui/architecture/model/catalog-presentation.js";
import { parameterLabel, policyOriginLabel, policyOriginTitle, readableValue } from "@explorer/shared/ui/architecture/model/policy-effect-presentation.js";
import { Entity } from "@explorer/shared/ui/components/entity.js";

import styles from "@explorer/features/seed-design/ui/components/configuration/configuration-policy-effects.module.css";

import type { ResolvedPolicyEffect } from "@monoatlas/analyzer/architecture";
import type { ReactElement, ReactNode } from "react";

const CONTRIBUTION_LABELS = { establishment: "Defines policy", parameterization: "Configures policy", target: "Sets scope" };

export function ConfigurationPolicyEffectCard({ effect, decisionId, children }: { effect: ResolvedPolicyEffect; decisionId: string; children?: ReactNode }): ReactElement {
  const origins = [...new Map(effect.origins.map((origin) => [JSON.stringify([origin.parameter, origin.decision?.id, origin.decision?.owner, origin.catalog?.id, origin.catalog?.module]), origin])).values()];
  const relationship = [...new Set(effect.origins.filter((origin) => origin.decision?.id === decisionId).map((origin) => CONTRIBUTION_LABELS[origin.purpose]))].join(" · ") ||
    (effect.origins.some((origin) => origin.catalog) ? "Catalog contract" : "");
  const locations = effect.locations.filter((location) => location.permission !== "out-of-scope" || location.presence !== "out-of-scope");

  return <article className={`${styles["configuration-policy-effect-card"]}`} aria-label={effect.label}>
    <span className={`${styles["configuration-policy-relationship"]}`}><Entity kind="effect" size={22} />{relationship}</span>
    <h4>{effect.label}</h4>
    <p>{effect.description}</p>
    {children}
    <details className={`${styles["configuration-policy-disclosure"]}`}>
      <summary>Inputs & conditions</summary>
      <div className={`${styles["configuration-policy-disclosure-body"]}`}>
        <h5>Depends on</h5>
        <dl>{origins.map((origin) => {
          const decision = origin.decision;
          const sources = effect.origins.filter((entry) => entry.parameter === origin.parameter && entry.decision?.id === decision?.id && entry.decision?.owner === decision?.owner && entry.catalog?.id === origin.catalog?.id && entry.catalog?.module === origin.catalog?.module);
          return <div key={JSON.stringify([origin.parameter, decision?.id, decision?.owner, origin.catalog?.id, origin.catalog?.module])}>
            <dt title={policyOriginTitle(origin)}>{policyOriginLabel(origin)}</dt>
            <dd>{decision ? readableValue(origin.parameter, decision.value, decision.id) : readableValue(origin.parameter, effect.parameters[origin.parameter] ?? null)}<span className={`${styles["configuration-policy-input-source"]}`}>{[...new Set(sources.map((entry) => CONTRIBUTION_LABELS[entry.purpose]))].join(" · ")}</span><span className={`${styles["configuration-policy-input-source"]}`} title={policyOriginTitle(origin)}>{decision ? `${decision.scope === "repository" ? "Repository" : decision.owner} · ${decision.source}${decision.preset ? ` · ${decision.preset.preset} v${decision.preset.version}` : ""}` : `Catalog contract · ${catalog.modules[origin.catalog?.module ?? ""]?.label ?? origin.catalog?.module ?? "Architecture catalog"}`}</span></dd>
          </div>;
        })}</dl>
        {effect.unresolvedInputs.length > 0 && <div><h5>Evaluated at each location</h5><ul>{effect.unresolvedInputs.map((input) => <li key={input.parameter}>{parameterLabel(input.parameter)}</li>)}</ul></div>}
        {effect.conditions.length > 0 && <div><h5>Conditions</h5><ul>{effect.conditions.map((condition) => <li key={condition.id}>{condition.description}</li>)}</ul></div>}
        {effect.projection.support === "unsupported" && <p>{effect.projection.reason}</p>}
        {locations.length > 0 && <details className={`${styles["configuration-policy-locations"]}`}><summary>Affected locations ({locations.length})</summary><ul>{locations.map((location) => <li key={location.path}><code>{location.path}</code><span>{location.permission} · presence: {location.presence}</span><p>{location.reason}</p>{location.conditions.map((condition) => <p key={condition.id}>{condition.description}</p>)}</li>)}</ul></details>}
        <p>All applicable policy effects combine at each location.</p>
      </div>
    </details>
  </article>;
}
