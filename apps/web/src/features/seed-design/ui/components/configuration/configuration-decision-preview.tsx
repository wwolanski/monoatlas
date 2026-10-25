import { previewArchitectureDecision } from "@repoatlas/analyzer/architecture";
import { useMemo, useState, type ReactElement, type ReactNode } from "react";

import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";

import { ConfigurationRuleApplication } from "@web/features/seed-design/ui/components/configuration/configuration-rule-application.js";

import type { RuleApplication, RuleApplicationComparison, SeedProject } from "@repoatlas/analyzer/architecture";

const outcomeDescriptions = {
  "requirements-changed": "Policy requirements change in the scopes shown below.",
  "origins-only": "The requirements stay the same; their activation sources change.",
  "config-only": "Configuration changes without changing policy requirements.",
  unchanged: "No configuration or requirement changes.",
  unresolved: "Some requirement impacts need more context; their activation is not confirmed by this preview.",
};

export function ConfigurationDecisionPreview({ decisionId, owner, project, renderRuleReference }: { decisionId: string; owner: string; project: SeedProject; renderRuleReference?: (code: string) => ReactNode }): ReactElement {
  const definition = catalog.decisions[decisionId];
  const [value, setValue] = useState("");
  const preview = useMemo(() => value ? previewArchitectureDecision({ architecture: project.architecture, paths: project.design.paths,
    decision: decisionId, value, featureName: definition.scope === "feature" ? owner : undefined, featureNames: project.design.featureNames }) : null,
  [project, decisionId, owner, definition.scope, value]);
  const requirement = (application: RuleApplication): ReactNode => renderRuleReference ? renderRuleReference(application.ruleId) : <><code>{application.ruleId}</code><strong className="configuration-policy-requirement">{application.summary}</strong></>;
  const applicationList = (label: string, applications: readonly RuleApplication[]): ReactElement => <section aria-label={label}>
    <h4>{label} ({new Set(applications.map((application) => application.ruleId)).size} requirements · {applications.length} applications)</h4>
    {applications.length ? <ul className="configuration-policy-checks">{applications.map((application) => <li className="configuration-policy-check" key={application.id}>
      {requirement(application)}<ConfigurationRuleApplication application={application} />
    </li>)}</ul> : <p>None</p>}
  </section>;
  const changes = (label: string, entries: RuleApplicationComparison["change"]): ReactElement => <section aria-label={label}><h4>{label} ({entries.length} applications)</h4>
    {entries.length ? entries.map((change) => <details className="configuration-policy-disclosure" key={change.id}><summary>{change.ruleId} · {change.after?.summary ?? change.before?.summary} · {change.after?.owner ?? change.before?.owner}</summary>
      {change.before && <><h5>Before</h5><ConfigurationRuleApplication application={change.before} /></>}{change.after && <><h5>After</h5><ConfigurationRuleApplication application={change.after} /></>}
    </details>) : <p>None</p>}
  </section>;
  return <section aria-label="Decision change preview" className="configuration-decision-preview">
    <p>Compare a proposed choice with the current design.</p>
    <p className="configuration-policy-results-note">Preview only · configuration not written · checks not run · no pass result</p>
    <label className="field"><span className="field-label">Proposed choice</span><select aria-label="Proposed choice" value={value} onChange={(event) => setValue(event.target.value)}>
      <option value="">Choose an option</option>{Object.entries(definition.options).map(([option, entry]) => <option key={option} value={option}>{entry.label}</option>)}
    </select></label>
    {preview && <>
      <p role="status">{preview.status === "ready" ? "Proposal ready" : "Proposal unresolved"} · {preview.outcome.replaceAll("-", " ")}</p>
      <p>{outcomeDescriptions[preview.outcome]}</p>
      <p>{preview.request.before ?? "None"} → {preview.request.after} · {preview.request.scope}: {preview.request.owner}</p>
      <p>Compared owners: {preview.comparedOwners.join(", ") || "Unresolved"}. Recalculated from the current configuration.</p>
      {preview.conflicts.length > 0 && <ul aria-label="Proposal conflicts">{preview.conflicts.map((conflict, index) => <li key={`${conflict.code}:${index}`}>{conflict.message}{conflict.choices?.length ? <p>Available choices: {conflict.choices.join(", ")}</p> : null}</li>)}</ul>}
      <section aria-label="Configuration diff"><h4>Configuration diff</h4>{preview.configurationChanges.length ? <ul>{preview.configurationChanges.map((change) => <li key={change.path}>
        <code>{change.path}</code><p>{JSON.stringify(change.before) ?? "unset"} → {JSON.stringify(change.after) ?? "unset"}</p><p>{change.requested ? "Requested" : "Required consequence"} · {change.operation}: {change.reason}</p>
      </li>)}</ul> : <p>No configuration changes.</p>}</section>
      {preview.counts && <p>{preview.counts.rules.controls} rule controls · {preview.counts.rules.applications} rule applications changed · {preview.counts.validations.controls} project validation controls · {preview.counts.validations.applications} validation applications changed</p>}
      {preview.requirements && <>
        {applicationList("Enable requirements", preview.requirements.enable)}
        {applicationList("Disable requirements", preview.requirements.disable)}
        {changes("Changed requirements", preview.requirements.change)}
        {changes("Origins-only changes", preview.requirements.originsOnly)}
        {changes("Unresolved applications", preview.requirements.unresolved)}
      </>}
      {preview.validations && (preview.counts?.validations.applications ?? 0) > 0 && <details className="configuration-policy-disclosure"><summary>Project validation changes</summary>
        {applicationList("Enable project validations", preview.validations.enable)}{applicationList("Disable project validations", preview.validations.disable)}{changes("Changed project validations", preview.validations.change)}{changes("Validation origins-only changes", preview.validations.originsOnly)}{changes("Unresolved project validations", preview.validations.unresolved)}
      </details>}
      {preview.consequences && <details className="configuration-policy-disclosure"><summary>Other consequences: {preview.consequences.structure.length} structure changes · {preview.consequences.dependencies.length} dependency changes · {preview.consequences.reviews.length} review changes</summary>
        {Object.entries(preview.consequences).map(([kind, entries]) => <section key={kind}><h4>{kind}</h4>{entries.length ? entries.map((entry) => <div key={entry.id}><code>{entry.id}</code><h5>Before</h5><pre>{JSON.stringify(entry.before, null, 2) ?? "unset"}</pre><h5>After</h5><pre>{JSON.stringify(entry.after, null, 2) ?? "unset"}</pre></div>) : <p>None</p>}</section>)}
      </details>}
      <details className="configuration-policy-disclosure"><summary>Preview scope & limits</summary><p>Input fingerprint: <code>{preview.request.fingerprint}</code></p><ul>{preview.limitations.map((limitation) => <li key={limitation}>{limitation}</li>)}</ul></details>
    </>}
  </section>;
}
