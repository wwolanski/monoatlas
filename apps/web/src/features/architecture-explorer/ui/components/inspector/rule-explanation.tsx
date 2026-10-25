import { ArrowTopRightIcon } from "@radix-ui/react-icons";
import { IconButton, Tooltip } from "@radix-ui/themes";

import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { PolicyEffectDetails } from "@web/shared/ui/architecture/policy-effect-details.js";

import { ControlStatusButton } from "@web/features/architecture-explorer/ui/components/inspector/control-status-button.js";

import type { ArchitectureControlExplanation, ControlCoverage } from "@repoatlas/analyzer/architecture";
import type { ReactElement, ReactNode } from "react";

interface RuleExplanationProps {
  explanation: ArchitectureControlExplanation;
  rule: ControlCoverage["rules"][number];
  renderRuleReference: (code: string) => ReactNode;
  onShowEffect: (effectId: string, owner: string) => void;
  onConfigureDecision?: (decisionId: string, owner: string) => void;
}

const locationRequirements = {
  required: "Required location",
  optional: "Optional location",
  forbidden: "Location excluded by this policy",
  mixed: "Location requirements vary within this folder",
  unknown: "Location requirement is unknown",
  "out-of-scope": null,
};

export function RuleExplanation({ explanation, rule, renderRuleReference, onShowEffect, onConfigureDecision }: RuleExplanationProps): ReactElement {
  return <div className="node-tab-content rule-inspector-content" aria-label={`Why ${rule.ruleId} applies`}>
    <div className="rule-inspector-heading">{renderRuleReference(rule.ruleId)}<ControlStatusButton rule={rule} /></div>
    <p className="inspector-intro">Why this rule applies to the selected location.</p>
    {explanation.effects.map(({ effect, evaluation, relation, context }) => <section className="rule-effect-card" key={effect.instanceId}>
      <div className="rule-effect-heading"><h3>{effect.label}</h3>
        <Tooltip content={effect.projection.support === "spatial" ? `Show ${effect.label} in structure` : `Spatial explanation is unsupported. ${effect.projection.reason}`} maxWidth="320px">
          <span className="rule-inspection-trigger" tabIndex={effect.projection.support === "spatial" ? undefined : 0}>
            <IconButton type="button" size="1" variant="soft" disabled={effect.projection.support !== "spatial"} aria-label={`Show ${effect.label} in structure`} onClick={() => onShowEffect(effect.instanceId, effect.owner)}><ArrowTopRightIcon /></IconButton>
          </span>
        </Tooltip>
      </div>
      <div className="rule-effect-assessment"><span className={`policy-status-label status-${evaluation.permission}`}>{evaluation.permission === "out-of-scope" ? "Out of scope" : evaluation.permission}</span>{locationRequirements[evaluation.presence] && <span className="rule-effect-presence">{locationRequirements[evaluation.presence]}</span>}</div>
      <p className="effect-relation">{relation === "descendant-summary" ? "Descendant summary — this is not a local control for every file." : `Application: ${relation}`}</p>
      <p className="rule-effect-reason">{evaluation.reason}</p>
      {evaluation.conditions.length > 0 && <div className="rule-effect-conditions"><h4>Conditions at this location</h4><ul>{evaluation.conditions.map((condition) => <li key={condition.id}>{condition.description}</li>)}</ul></div>}
      <div className="policy-effect-actions">
        {[...new Map(effect.origins.map((origin) => [`${origin.decision.owner}:${origin.decision.id}`, origin.decision])).values()].map((decision) => <button type="button" key={`${decision.owner}:${decision.id}`} disabled={!onConfigureDecision} onClick={() => onConfigureDecision?.(decision.id, decision.owner)}>Configure {catalog.decisions[decision.id]?.label ?? decision.id}</button>)}
      </div>
      <details className="rule-effect-contract"><summary>Policy details and decision sources</summary><PolicyEffectDetails effect={effect} compact renderRuleReference={renderRuleReference} /></details>
      {context.inputs.length > 0 && <details className="rule-effect-contract"><summary>Code context used by this control</summary><dl className="rule-context-inputs">{context.inputs.map((input) => <div key={input.parameter}><dt>{input.parameter}</dt><dd>{input.status === "resolved" ? JSON.stringify(input.value) : "Further code context required"}</dd></div>)}</dl></details>}
    </section>)}
    <p className="field-hint rule-inspector-note">These are architecture constraints. The status icon shows whether the check has actually run.</p>
  </div>;
}
