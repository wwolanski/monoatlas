import type { RuleApplication } from "@repoatlas/analyzer/architecture";
import type { ReactElement } from "react";

export function ConfigurationRuleApplication({ application }: { application: RuleApplication }): ReactElement {
  return <div className="configuration-rule-application">
    <p>{application.applicability === "applicable" ? "Applicable" : application.applicability === "out-of-scope" ? "Out of scope" : "Unresolved"} · {application.controls.enabled ? "Enabled" : "Disabled"} · {application.controls.severity} · Not run</p>
    <dl>
      <div><dt>Family</dt><dd>{application.family}</dd></div>
      <div><dt>Scope</dt><dd>{application.scope}: {application.owner}</dd></div>
      <div><dt>Target</dt><dd>{application.target.id}</dd></div>
      <div><dt>Paths</dt><dd>{application.target.paths.length ? application.target.paths.join(", ") : "No target paths"}</dd></div>
    </dl>
    <details className="configuration-policy-disclosure"><summary>Parameters & controls</summary><pre>{JSON.stringify({ parameters: application.parameters, conditions: application.conditions, controls: application.controls }, null, 2)}</pre></details>
  </div>;
}
