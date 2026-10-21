import { type ReactElement } from "react";

import { RuleReference } from "@web/features/registry/index.js";
import { ControlStatusButton } from "@web/features/structure/ui/control-status-button.js";

import type { ControlCoverage } from "@repoatlas/analyzer/architecture";

interface NodeChecksProps { coverage: ControlCoverage; }

export function NodeChecks({ coverage }: NodeChecksProps): ReactElement {
  const { rules, reviews } = coverage;
  return <div className="node-tab-content">
    <p className="inspector-intro">These architectural checks apply to this location, including checks inherited from its enclosing boundary.</p>
    <section aria-label="Automated checks">
      <h3 className="inspector-subheading">Automated checks <span>{rules.length}</span></h3>
      <p className="field-hint">Hover over or focus a status icon for execution and configuration details.</p>
      {rules.length ? <ul className="node-rule-list">{rules.map((rule) => <li key={rule.ruleId}>
        <div className="node-rule-row"><RuleReference code={rule.ruleId} /><ControlStatusButton rule={rule} /></div>
      </li>)}</ul> : <p className="inspector-empty">No automated checks are declared for this location.</p>}
    </section>
    <section className="node-review-section" aria-label="Human review">
      <h3 className="inspector-subheading">Human review <span>{reviews.length}</span></h3>
      <p className="field-hint">Review items are not automatic checks.</p>
      {reviews.length ? reviews.map((review) => <details className="inspector-disclosure" key={review.id}><summary><span>{review.label}</span> · Needs review</summary><p>{review.description}</p></details>) : <p className="inspector-empty">No additional review guidance is declared for this location.</p>}
    </section>
  </div>;
}
