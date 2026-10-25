import type { RuleApplication } from "@repoatlas/analyzer/architecture";
import type { ReactElement } from "react";

export function ConfigurationRuleApplication({ application }: { application: RuleApplication }): ReactElement {
  return <div className="configuration-rule-application">
    <p>{application.applicability === "applicable" ? "Applicable" : application.applicability === "out-of-scope" ? "Out of scope" : "Unresolved"} · {application.controls.enabled ? "Enabled" : "Disabled"} · {application.controls.severity} · Not run</p>
    {!application.controls.enabled && <p>Required by policy when applicable; execution is disabled by the user control.</p>}
    {application.applicability === "out-of-scope" && <p>Policy conditions do not activate this requirement in this scope.</p>}
    {application.applicability === "unknown" && <p>Activation cannot be resolved from the available inputs.</p>}
    <p>{application.scope}: {application.owner}</p>
    <details className="configuration-policy-disclosure"><summary>Scope, parameters & sources</summary>
      <dl>
        <div><dt>Entry kind</dt><dd>{application.kind === "project-validation" ? "Project validation" : "Rule"}</dd></div>
        <div><dt>Family</dt><dd>{application.family}</dd></div>
        <div><dt>Subject</dt><dd>{application.subject}</dd></div>
        <div><dt>Target</dt><dd>{application.target.id}</dd></div>
        <div><dt>Paths</dt><dd>{application.target.paths.length ? application.target.paths.join(", ") : "No target paths"}</dd></div>
      </dl>
      <pre>{JSON.stringify({ parameters: application.parameters, conditions: application.conditions, origins: application.origins, unresolvedInputs: application.unresolvedInputs, controls: application.controls }, null, 2)}</pre>
    </details>
  </div>;
}
