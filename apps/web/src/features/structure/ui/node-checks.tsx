import { type ReactElement } from "react";

import { RuleReference } from "@web/features/registry/index.js";

import type { ControlCoverage } from "@repoatlas/analyzer/architecture";

interface NodeChecksProps { coverage: ControlCoverage; }

function statusLabel(status: string): string {
  if (status === "not-run") return "Not run";
  if (status === "review") return "Needs review";
  if (status === "unavailable") return "No executor";
  return status.replaceAll("-", " ");
}

export function NodeChecks({ coverage }: NodeChecksProps): ReactElement {
  const { rules, reviews } = coverage;
  return <div className="node-tab-content">
    <p className="inspector-intro">These architectural checks apply to this location, including checks inherited from its enclosing boundary. A feature root summarizes its layers. This view has not read repository rule settings or run providers, so it cannot report a pass or violation.</p>
    <section aria-label="Automated checks">
      <h3 className="inspector-subheading">Automated checks <span>{rules.length}</span></h3>
      <p className="field-hint">Rule declarations identify relevant checks. Runtime configuration, executor availability, and execution results are unknown here.</p>
      {rules.length ? <ul className="node-rule-list">{rules.map((rule) => <li key={rule.ruleId}>
        <RuleReference code={rule.ruleId} /><span className="choice-source">{statusLabel(rule.status)}</span>
        <details className="inspector-disclosure"><summary>Control status</summary>
          <p>Runtime configuration: {rule.configuration.enabled === null ? "unknown" : rule.configuration.enabled ? "enabled" : "disabled"}; path exception: {rule.configuration.excepted ? "matched" : "unknown"}.</p>
          {rule.executors.map(({ executor, availability, status }) => <p key={`${executor.provider}:${executor.integration}:${executor.rule}`}>{executor.provider} / {executor.integration}: availability {availability}, status {statusLabel(status)}.</p>)}
        </details>
      </li>)}</ul> : <p className="inspector-empty">No automated checks are declared for this location.</p>}
    </section>
    <section className="node-review-section" aria-label="Human review">
      <h3 className="inspector-subheading">Human review <span>{reviews.length}</span></h3>
      <p className="field-hint">Review items are not automatic checks.</p>
      {reviews.length ? reviews.map((review) => <details className="inspector-disclosure" key={review.id}><summary><span>{review.label}</span> · Needs review</summary><p>{review.description}</p></details>) : <p className="inspector-empty">No additional review guidance is declared for this location.</p>}
    </section>
  </div>;
}
