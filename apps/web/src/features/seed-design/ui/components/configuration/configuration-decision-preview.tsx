import { previewArchitectureDecision } from "@repoatlas/analyzer/architecture";
import { useMemo, useState, type ReactElement } from "react";

import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";

import { ConfigurationRuleApplication } from "@web/features/seed-design/ui/components/configuration/configuration-rule-application.js";

import type { RuleApplication, SeedProject } from "@repoatlas/analyzer/architecture";

export function ConfigurationDecisionPreview({ decisionId, owner, project }: { decisionId: string; owner: string; project: SeedProject }): ReactElement {
  const definition = catalog.decisions[decisionId];
  const [value, setValue] = useState("");
  const preview = useMemo(() => value ? previewArchitectureDecision({ architecture: project.architecture, paths: project.design.paths,
    decision: decisionId, value, featureName: definition.scope === "feature" ? owner : undefined, featureNames: project.design.featureNames }) : null,
  [project, decisionId, owner, definition.scope, value]);
  const applicationList = (label: string, applications: readonly RuleApplication[]): ReactElement => <section aria-label={label}>
    <h4>{label} ({applications.length} applications)</h4>
    {applications.length ? <ul className="configuration-policy-checks">{applications.map((application) => <li className="configuration-policy-check" key={application.id}>
      <strong>{application.ruleId}</strong><ConfigurationRuleApplication application={application} />
    </li>)}</ul> : <p>None</p>}
  </section>;
  return <section aria-label="Decision change preview" className="configuration-decision-preview">
    <p>Compare a proposed choice with the current design.</p>
    <p className="configuration-policy-results-note">Preview only · configuration not written · checks not run · no pass result</p>
    <label className="field"><span className="field-label">Proposed choice</span><select aria-label="Proposed choice" value={value} onChange={(event) => setValue(event.target.value)}>
      <option value="">Choose an option</option>{Object.entries(definition.options).map(([option, entry]) => <option key={option} value={option}>{entry.label}</option>)}
    </select></label>
    {preview && <>
      <p role="status">{preview.status === "ready" ? "Proposal ready" : "Proposal unresolved"} · {preview.outcome.replaceAll("-", " ")}</p>
      <p>{preview.request.before ?? "None"} → {preview.request.after} · {preview.request.scope}: {preview.request.owner}</p>
      {preview.conflicts.length > 0 && <ul>{preview.conflicts.map((conflict, index) => <li key={`${conflict.code}:${index}`}>{conflict.message}</li>)}</ul>}
      <section aria-label="Configuration diff"><h4>Configuration diff</h4>{preview.configurationChanges.length ? <ul>{preview.configurationChanges.map((change) => <li key={change.path}>
        <code>{change.path}</code><p>{JSON.stringify(change.before) ?? "unset"} → {JSON.stringify(change.after) ?? "unset"}</p><p>{change.requested ? "Requested" : "Required consequence"}: {change.reason}</p>
      </li>)}</ul> : <p>No configuration changes.</p>}</section>
      {preview.counts && <p>{preview.counts.rules.controls} rule controls · {preview.counts.rules.applications} rule applications changed · {preview.counts.validations.controls} project validation controls · {preview.counts.validations.applications} validation applications changed</p>}
      {preview.requirements && <>
        {applicationList("Enable requirements", preview.requirements.enable)}
        {applicationList("Disable requirements", preview.requirements.disable)}
        <section aria-label="Changed requirements"><h4>Changed requirements ({preview.requirements.change.length} applications)</h4>{preview.requirements.change.map((change) => <details className="configuration-policy-disclosure" key={change.id}><summary>{change.ruleId} · {change.after?.owner ?? change.before?.owner}</summary>
          {change.before && <><h5>Before</h5><ConfigurationRuleApplication application={change.before} /></>}{change.after && <><h5>After</h5><ConfigurationRuleApplication application={change.after} /></>}
        </details>)}</section>
        <p>{preview.requirements.originsOnly.length} origins-only changes · {preview.requirements.unresolved.length} unresolved applications</p>
      </>}
      {preview.consequences && <p>Other consequences: {preview.consequences.structure.length} structure changes · {preview.consequences.dependencies.length} dependency changes · {preview.consequences.reviews.length} review changes</p>}
      <ul>{preview.limitations.map((limitation) => <li key={limitation}>{limitation}</li>)}</ul>
    </>}
  </section>;
}
