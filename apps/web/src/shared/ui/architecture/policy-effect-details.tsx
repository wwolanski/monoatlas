import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";

import type { ResolvedPolicyEffect } from "@repoatlas/analyzer/architecture";
import type { ReactElement, ReactNode } from "react";

import "@web/shared/ui/architecture/policy-effect-details.css";

const PARAMETER_LABELS: Record<string, string> = {
  mode: "Write access",
  engine: "State engine",
  binding: "UI state binding",
  state: "State contract",
  owner: "Owner",
  placement: "Selector placement",
  hooks: "Hook placement",
  module: "Module",
};

function readableValue(parameter: string, value: string | null, decisionId?: string): string {
  if (value === null) return "Not resolved";
  if (decisionId) {
    const option = catalog.decisions[decisionId]?.options[value];
    if (option) return option.label;
  }
  if (parameter === "engine") return catalog.stateEngines[value]?.label ?? value;
  if (parameter === "owner") return catalog.modules[value]?.label ?? value;
  if (parameter === "module") return catalog.modules[value]?.label ?? value;
  if (parameter === "state") {
    try {
      const parsed: unknown = JSON.parse(value);
      if (parsed && typeof parsed === "object") return JSON.stringify(parsed, null, 2);
    } catch {
      // Most state contracts are short identifiers, which are clearer as written.
    }
  }
  return value;
}

function parameterLabel(parameter: string, decisionId?: string): string {
  return (decisionId && catalog.decisions[decisionId]?.label) ?? PARAMETER_LABELS[parameter] ??
    parameter.replace(/[-_]/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function PolicyEffectDetails({ effect, compact = false, renderRuleReference }: {
  effect: ResolvedPolicyEffect;
  compact?: boolean;
  renderRuleReference?: (code: string) => ReactNode;
}): ReactElement {
  const origins = [...new Map(effect.origins.map((origin) => [JSON.stringify(origin), origin])).values()];
  const assessments = [...new Map(effect.locations.filter((location) => location.permission !== "out-of-scope" || location.presence !== "out-of-scope").map((location) => [JSON.stringify([location.permission, location.presence, location.reason, location.conditions]), location])).values()];
  const decisionForParameter = new Map(effect.origins.map((origin) => [origin.parameter, origin.decision.id]));

  return <article className="policy-effect-details">
    <header className="policy-effect-heading">
      <div>
        <span className="policy-effect-kicker">Policy effect</span>
        <h5>{effect.label}</h5>
      </div>
      <span className="policy-effect-scope">{effect.scope} · {effect.owner}</span>
    </header>
    <p className="policy-effect-description">{effect.description}</p>

    {Object.keys(effect.parameters).length > 0 && <section className="policy-effect-parameters-section" aria-label="Effect parameters">
      <h6>Effect parameters</h6>
      <dl className="policy-effect-parameters">{Object.entries(effect.parameters).map(([parameter, value]) => {
        const decisionId = decisionForParameter.get(parameter);
        return <div className="policy-effect-parameter" key={parameter}>
          <dt>{parameterLabel(parameter, decisionId)}</dt>
          <dd>{readableValue(parameter, value, decisionId)}</dd>
        </div>;
      })}</dl>
    </section>}

    <section className="policy-effect-check-section" aria-label="Linked checks">
      <div className="policy-effect-section-heading">
        <h6>Linked checks</h6>
        <span>Related rules provide evidence; the effect describes the architecture contract.</span>
      </div>
      {effect.checks.length > 0 ? <ul className="policy-effect-checks">{effect.checks.map((check) => <li className="policy-effect-check" key={check.rule}>
        {renderRuleReference ? renderRuleReference(check.rule) : <code className="policy-effect-check-code">{check.rule}</code>}
        <p>{check.limitations}</p>
      </li>)}</ul> : <p className="policy-effect-no-checks">No linked checks are declared for this effect.</p>}
    </section>

    {effect.conditions.length > 0 && <details className="policy-effect-extra">
      <summary>Conditions ({effect.conditions.length})</summary>
      <ul>{effect.conditions.map((condition) => <li key={condition.id}>{condition.description}</li>)}</ul>
    </details>}
    {!compact && assessments.length > 0 && <details className="policy-effect-extra">
      <summary>Resolved locations ({assessments.length})</summary>
      <ul>{assessments.map((assessment) => <li key={JSON.stringify([assessment.permission, assessment.presence, assessment.reason, assessment.conditions])}>
        <strong>{assessment.permission}</strong> · presence: {assessment.presence}. {assessment.reason}
        {assessment.conditions.length > 0 && <ul>{assessment.conditions.map((condition) => <li key={condition.id}>{condition.description}</li>)}</ul>}
      </li>)}</ul>
    </details>}
    <details className="policy-effect-extra policy-effect-origins">
      <summary>Why this applies ({origins.length} source{origins.length === 1 ? "" : "s"})</summary>
      <ul>{origins.map((origin) => <li key={JSON.stringify(origin)}>
        {catalog.decisions[origin.decision.id]?.label ?? origin.decision.id}: {readableValue(origin.parameter, origin.decision.value, origin.decision.id)}
        <span> · {origin.purpose} of {parameterLabel(origin.parameter, origin.decision.id)} · {origin.decision.scope}: {origin.decision.owner} · source: {origin.decision.source}{origin.decision.preset ? ` (${origin.decision.preset.preset}@${origin.decision.preset.version})` : ""}</span>
      </li>)}</ul>
    </details>
    {effect.projection.support === "unsupported" && <p className="policy-effect-projection-note">Structure projection unavailable: {effect.projection.reason}</p>}
    <p className="policy-effect-caveat">Effects combine with other applicable effects. This view does not establish execution.</p>
  </article>;
}
