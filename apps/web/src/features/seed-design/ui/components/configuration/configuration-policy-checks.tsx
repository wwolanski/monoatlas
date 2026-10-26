import { ConfigurationRuleApplication } from "@web/features/seed-design/ui/components/configuration/configuration-rule-application.js";
import { policyCheckRows } from "@web/features/seed-design/ui/model/policy-check-presentation.js";

import type { ArchitectureDecisionPreview, ResolvedPolicyEffect, RuleApplication } from "@repoatlas/analyzer/architecture";
import type { ReactElement, ReactNode } from "react";

export function ConfigurationPolicyChecks({ applications, effects, preview, owner, renderRuleReference }: {
  applications: readonly RuleApplication[]; effects: readonly ResolvedPolicyEffect[]; preview: ArchitectureDecisionPreview | null;
  owner: string; renderRuleReference?: (code: string) => ReactNode;
}): ReactElement {
  if (preview && !preview.candidateModel) return <p className="configuration-policy-intro">Resolve the related choices above to see the requirements for this option.</p>;
  const rows = policyCheckRows(applications, effects, preview);
  const active = rows.filter((row) => row.state === "active").length;
  const inactive = rows.filter((row) => row.state === "inactive").length;
  return <section aria-label="Linked requirements">
    <p className="configuration-policy-intro">{rows.length ? <>{active} required{inactive > 0 ? ` · ${inactive} not required` : ""}<span className="configuration-policy-results-note">Policy requirements, not source check results.</span></> : "No linked checks are declared for this decision."}</p>
    <ul className="configuration-policy-checks">{rows.map((row) => {
      const application = row.applications.find(({ after }) => after)?.after ?? row.applications[0].before!;
      return <li key={`${row.owner}:${row.rule}`} className="configuration-policy-check" data-state={row.state} data-rule-id={row.rule}>
        <div className="configuration-check-heading">
          <span className="configuration-check-state" aria-label={row.state === "active" ? "Required" : row.state === "inactive" ? "Not required" : row.state === "disabled" ? "Disabled in configuration" : "Needs configuration"} />
          {renderRuleReference ? renderRuleReference(row.rule) : <div><code>{row.rule}</code><strong className="configuration-policy-requirement">{application.summary}</strong></div>}
        </div>
        {row.owner !== owner && <p className="configuration-check-owner">{row.owner === "repository" ? "Whole repository" : `Feature: ${row.owner}`}</p>}
        {application.kind === "project-validation" && <p className="configuration-check-owner">Project validation</p>}
        {row.applications.map(({ before, after }) => <ConfigurationRuleApplication key={(after ?? before!).id} application={after ?? { ...before!, applicability: "out-of-scope" }} before={before} comparing={preview !== null} />)}
        <details className="configuration-policy-disclosure configuration-check-explanation"><summary>What this check covers</summary>
          <div className="configuration-policy-disclosure-body">{row.effects.map((effect) => {
            const check = effect.checks.find(({ rule }) => rule === row.rule)!;
            return <p key={effect.instanceId}>{check.limitations}</p>;
          })}</div>
        </details>
      </li>;
    })}</ul>
  </section>;
}
