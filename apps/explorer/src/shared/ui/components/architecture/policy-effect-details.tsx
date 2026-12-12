import { catalog } from "@explorer/shared/ui/architecture/model/catalog-presentation.js";
import { parameterLabel, policyOriginLabel, policyOriginTitle, readableValue } from "@explorer/shared/ui/architecture/model/policy-effect-presentation.js";
import styles from "@explorer/shared/ui/components/architecture/policy-effect-details.module.css";

import type { RenderRuleReference } from "@explorer/shared/ui/rule-reference.types.js";
import type { ResolvedPolicyEffect } from "@monoatlas/analyzer/architecture";
import type { ReactElement } from "react";
export function PolicyEffectDetails({ effect, compact = false, renderRuleReference }: {
  effect: ResolvedPolicyEffect;
  compact?: boolean;
  renderRuleReference?: RenderRuleReference;
}): ReactElement {
  const origins = [...new Map(effect.origins.map((origin) => [JSON.stringify(origin), origin])).values()];
  const assessments = [...new Map(effect.locations.filter((location) => location.permission !== "out-of-scope" || location.presence !== "out-of-scope").map((location) => [JSON.stringify([location.permission, location.presence, location.reason, location.conditions]), location])).values()];
  const decisionForParameter = new Map(effect.origins.flatMap((origin) => origin.decision ? [[origin.parameter, origin.decision.id] as const] : []));

  return <article className={`${styles.policyEffectDetails} policy-effect-details`}>
    <header className={styles.policyEffectHeading}>
      <div>
        <span className={styles.policyEffectKicker}>Policy effect</span>
        <h5>{effect.label}</h5>
      </div>
      <span className={styles.policyEffectScope}>{effect.scope} · {effect.owner}</span>
    </header>
    <p className={styles.policyEffectDescription}>{effect.description}</p>

    {Object.keys(effect.parameters).length > 0 && <section className={styles.policyEffectParametersSection} aria-label="Effect parameters">
      <h6>Effect parameters</h6>
      <dl className={styles.policyEffectParameters}>{Object.entries(effect.parameters).map(([parameter, value]) => {
        const decisionId = decisionForParameter.get(parameter);
        return <div className={styles.policyEffectParameter} key={parameter}>
          <dt>{parameterLabel(parameter, decisionId)}</dt>
          <dd>{readableValue(parameter, value, decisionId)}</dd>
        </div>;
      })}</dl>
    </section>}

    <section className={styles.policyEffectCheckSection} aria-label="Linked checks">
      <div className={styles.policyEffectSectionHeading}>
        <h6>Linked checks</h6>
        <span>Related rules provide evidence; the effect describes the architecture contract.</span>
      </div>
      {effect.checks.length > 0 ? <ul className={styles.policyEffectChecks}>{effect.checks.map((check) => <li className={styles.policyEffectCheck} key={check.rule}>
        {renderRuleReference ? renderRuleReference(check.rule, { layout: "compact" }) : <code className={styles.policyEffectCheckCode}>{check.rule}</code>}
        <p>{check.limitations}</p>
      </li>)}</ul> : <p className={styles.policyEffectNoChecks}>No linked checks are declared for this effect.</p>}
    </section>

    {effect.conditions.length > 0 && <details className={styles.policyEffectExtra}>
      <summary>Conditions ({effect.conditions.length})</summary>
      <ul>{effect.conditions.map((condition) => <li key={condition.id}>{condition.description}</li>)}</ul>
    </details>}
    {!compact && assessments.length > 0 && <details className={styles.policyEffectExtra}>
      <summary>Resolved locations ({assessments.length})</summary>
      <ul>{assessments.map((assessment) => <li key={JSON.stringify([assessment.permission, assessment.presence, assessment.reason, assessment.conditions])}>
        <strong>{assessment.permission}</strong> · presence: {assessment.presence}. {assessment.reason}
        {assessment.conditions.length > 0 && <ul>{assessment.conditions.map((condition) => <li key={condition.id}>{condition.description}</li>)}</ul>}
      </li>)}</ul>
    </details>}
    <details className={styles.policyEffectExtra}>
      <summary>Why this applies ({origins.length} source{origins.length === 1 ? "" : "s"})</summary>
      <ul>{origins.map((origin) => {
        const decision = origin.decision;
        return <li key={JSON.stringify(origin)} title={policyOriginTitle(origin)}>
          {policyOriginLabel(origin)}{decision ? `: ${readableValue(origin.parameter, decision.value, decision.id)}` : ""}
          <span> · {origin.purpose} of {parameterLabel(origin.parameter, decision?.id)}{decision ? ` · ${decision.scope}: ${decision.owner} · source: ${decision.source}${decision.preset ? ` (${decision.preset.preset}@${decision.preset.version})` : ""}` : ` · module: ${catalog.modules[origin.catalog?.module ?? ""]?.label ?? origin.catalog?.module ?? "Architecture catalog"}`}</span>
        </li>;
      })}</ul>
    </details>
    {effect.projection.support === "unsupported" && <p className={styles.policyEffectProjectionNote}>Structure projection unavailable: {effect.projection.reason}</p>}
    <p className={styles.policyEffectCaveat}>Effects combine with other applicable effects. This view does not establish execution.</p>
  </article>;
}
