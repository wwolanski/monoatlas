import { explainArchitectureControl } from "@repoatlas/analyzer/architecture";
import { type ReactElement } from "react";

import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { PolicyEffectDetails } from "@web/shared/ui/architecture/policy-effect-details.js";

import { ControlStatusButton } from "@web/features/architecture-explorer/ui/components/inspector/control-status-button.js";

import type { ArchitecturePolicyModel, ArchitectureReferenceNode, ControlCoverage } from "@repoatlas/analyzer/architecture";
import type { ReactNode } from "react";

interface NodeChecksProps { policyModel: ArchitecturePolicyModel; node: ArchitectureReferenceNode; onShowEffect: (effectId: string, owner: string) => void; onConfigureDecision?: (decisionId: string, owner: string) => void; coverage: ControlCoverage; renderRuleReference: (code: string) => ReactNode; }

export function NodeChecks({ coverage, renderRuleReference, policyModel, node, onShowEffect, onConfigureDecision }: NodeChecksProps): ReactElement {
  const { rules, reviews } = coverage;
  return <div className="node-tab-content">
    <p className="inspector-intro">Checks may be local, inherited, conditional, or summaries of descendants. Contract explanations are separate from execution status.</p>
    <section aria-label="Automated checks">
      <h3 className="inspector-subheading">Automated checks <span>{rules.length}</span></h3>
      <p className="field-hint">Hover over or focus a status icon for execution and configuration details.</p>
      {rules.length ? <ul className="node-rule-list">{rules.map((rule) => {
        const explanation = explainArchitectureControl(policyModel, { path: node.path, kind: node.kind, ruleId: rule.ruleId, coverage });
        return <li key={rule.ruleId}>
        <div className="node-rule-row">{renderRuleReference(rule.ruleId)}<ControlStatusButton rule={rule} /></div>
        <details className="inspector-disclosure control-explanation"><summary>Why {rule.ruleId} applies</summary>
          {explanation.effects.length ? explanation.effects.map(({ effect, evaluation, relation, context }) => <section key={effect.instanceId}>
            <p className="effect-relation">{relation === "descendant-summary" ? "Descendant summary — this is not a local control for every file." : `Application: ${relation}`}</p>
            <p><strong>{evaluation.permission}</strong> · Presence: {evaluation.presence}</p><p>{evaluation.reason}</p>
            <PolicyEffectDetails effect={effect} compact />
            {evaluation.conditions.length > 0 && <ul>{evaluation.conditions.map((condition) => <li key={condition.id}>{condition.description}</li>)}</ul>}
            {context.inputs.length > 0 && <details><summary>Context required by this control</summary><ul>{context.inputs.map((input) => <li key={input.parameter}>{input.parameter}: {input.status === "resolved" ? JSON.stringify(input.value) : "Further code context required"}</li>)}</ul></details>}
            <div className="policy-effect-actions"><button type="button" onClick={() => onShowEffect(effect.instanceId, effect.owner)}>Show {effect.label} in structure</button>
              {[...new Map(effect.origins.map((origin) => [origin.decision.id, origin.decision])).values()].map((decision) => <button type="button" key={decision.id} onClick={() => onConfigureDecision?.(decision.id, effect.owner)}>Configure {catalog.decisions[decision.id]?.label ?? decision.id}</button>)}
            </div>
          </section>) : <p>Spatial explanation is {explanation.status}. Consult the rule reference for its declared inputs and recognition limits.</p>}
          <p className="field-hint">Execution status belongs to the control. This explanation does not establish that an individual effect passed.</p>
        </details>
      </li>;
      })}</ul> : <p className="inspector-empty">No automated checks are declared for this location.</p>}
    </section>
    <section className="node-review-section" aria-label="Human review">
      <h3 className="inspector-subheading">Human review <span>{reviews.length}</span></h3>
      <p className="field-hint">Review items are not automatic checks.</p>
      {reviews.length ? reviews.map((review) => <details className="inspector-disclosure" key={review.id}><summary><span>{review.label}</span> · Needs review</summary><p>{review.description}</p></details>) : <p className="inspector-empty">No additional review guidance is declared for this location.</p>}
    </section>
  </div>;
}
