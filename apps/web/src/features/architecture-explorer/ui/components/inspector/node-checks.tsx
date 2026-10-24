import { IconButton, Tooltip } from "@radix-ui/themes";
import { explainArchitectureControl } from "@repoatlas/analyzer/architecture";
import { Search } from "lucide-react";
import { type ReactElement } from "react";

import { ControlStatusButton } from "@web/features/architecture-explorer/ui/components/inspector/control-status-button.js";

import type { ArchitecturePolicyModel, ArchitectureReferenceNode, ControlCoverage } from "@repoatlas/analyzer/architecture";
import type { ReactNode } from "react";

interface NodeChecksProps { policyModel: ArchitecturePolicyModel; node: ArchitectureReferenceNode; onInspectRule: (ruleId: string) => void; coverage: ControlCoverage; renderRuleReference: (code: string) => ReactNode; }

export function NodeChecks({ coverage, renderRuleReference, policyModel, node, onInspectRule }: NodeChecksProps): ReactElement {
  const { rules, reviews } = coverage;
  return <div className="node-tab-content">
    <p className="inspector-intro">Checks for this location. Use the magnifying glass to see why a rule applies.</p>
    <section aria-label="Automated checks">
      <h3 className="inspector-subheading">Automated checks <span>{rules.length}</span></h3>
      <p className="field-hint">Hover over or focus a status icon for execution and configuration details.</p>
      {rules.length ? <ul className="node-rule-list">{rules.map((rule) => {
        const explanation = explainArchitectureControl(policyModel, { path: node.path, kind: node.kind, ruleId: rule.ruleId, coverage });
        const available = explanation.status === "available" && explanation.effects.length > 0;
        return <li key={rule.ruleId}>
        <div className="node-rule-row">{renderRuleReference(rule.ruleId)}<span className="node-rule-actions"><ControlStatusButton rule={rule} />
          <Tooltip side="left" maxWidth="320px" content={available ? `Why ${rule.ruleId} applies at this location. Open Rule inspector.` : `Spatial explanation is ${explanation.status}. Open the rule reference for its inputs and recognition limits.`}>
            <span className="rule-inspection-trigger" tabIndex={available ? undefined : 0}>
              <IconButton type="button" size="1" variant="ghost" color={available ? "violet" : "gray"} className="rule-inspection-button" disabled={!available} aria-label={`Why ${rule.ruleId} applies`} onClick={() => onInspectRule(rule.ruleId)}><Search size={16} aria-hidden="true" /></IconButton>
            </span>
          </Tooltip>
        </span></div>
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
