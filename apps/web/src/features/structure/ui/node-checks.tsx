import { type ReactElement } from "react";

import { RuleReference } from "@web/features/registry/index.js";

interface NodeChecksProps {
  rules: readonly string[];
  reviews: readonly { id: string; label: string; description: string }[];
}

export function NodeChecks({ rules, reviews }: NodeChecksProps): ReactElement {
  return <div className="node-tab-content">
    <p className="inspector-intro">Controls available for this reference, not results from a repository scan. Your repository configuration determines which checks run.</p>
    <section aria-label="Automated checks">
      <h3 className="inspector-subheading">Automated checks <span>{rules.length}</span></h3>
      <p className="field-hint">These rules inspect structure and code. Hover or focus for a summary; click to read the full rule.</p>
      {rules.length ? <ul className="node-rule-list">{rules.map((code) => <li key={code}><RuleReference code={code} /></li>)}</ul> : <p className="inspector-empty">No automated checks are declared for this location.</p>}
    </section>
    <section className="node-review-section" aria-label="Human review">
      <h3 className="inspector-subheading">Human review <span>{reviews.length}</span></h3>
      <p className="field-hint">A person or agent must assess these responsibilities. Passing automated checks does not verify them.</p>
      {reviews.length ? reviews.map((review) => <details className="inspector-disclosure" key={review.id}><summary>{review.label}</summary><p>{review.description}</p></details>) : <p className="inspector-empty">No additional review guidance is declared for this location.</p>}
    </section>
  </div>;
}
