import { useState, type ReactElement } from "react";

import { updateRepositoryUnits } from "@web/features/seed-design/domain/repository-draft.js";
import { JsonContractEditor } from "@web/features/seed-design/ui/components/repository/json-contract-editor.js";
import { RepositoryChoices } from "@web/features/seed-design/ui/components/repository/repository-choices.js";
import styles from "@web/features/seed-design/ui/components/repository/repository-designer.module.css";
import { RepositoryPackageEditor } from "@web/features/seed-design/ui/components/repository/repository-package-editor.js";

import type { RepositoryApplication, RepositoryModelConfig, RepositoryModelInspection, RepositorySystemConfig } from "@repoatlas/analyzer/architecture";

interface RepositoryOwnerEditorProps {
  config: RepositoryModelConfig;
  inspection: RepositoryModelInspection;
  onEdit: (update: (config: RepositoryModelConfig) => RepositoryModelConfig) => void;
}

export function RepositoryOwnerEditor({ config, inspection, onEdit }: RepositoryOwnerEditorProps): ReactElement {
  const applicationId = inspection.applicationId;
  const packageId = inspection.packageId;
  const app = applicationId ? config.applications[applicationId] : null;
  const pkg = packageId ? config.packages[packageId] : null;
  const workspaceId = app?.workspaceId ?? pkg?.workspaceId;
  const workspace = workspaceId ? config.workspaces[workspaceId] : null;
  const [root, setRoot] = useState(workspace?.root ?? "");
  const [units, setUnits] = useState(app?.units.join(", ") ?? "");
  return <div className={`${styles.editor} ${styles.stack}`}>
    <h2>{applicationId ?? packageId ?? "Repository"}{inspection.unitId ? ` / ${inspection.unitId}` : ""}{inspection.role ? ` / ${inspection.role}` : ""}</h2>
    <p><strong>{inspection.profile?.id ?? inspection.status}</strong> · role {inspection.role ?? "none"} · analysis not-run</p>
    <p className={styles.note}>{inspection.role === "ui" ? "Client UI presents React components, hooks and view models." : inspection.role === "presentation" ? "Server presentation owns inbound transport, validation and serialization." : "Select a unit or a role to inspect local choices. The model describes declared boundaries; files are not observed in the browser."}</p>
    {workspace && workspaceId && <form className={styles.stack} onSubmit={(event) => { event.preventDefault(); onEdit((current) => ({ ...current, workspaces: { ...current.workspaces, [workspaceId]: { root, manifest: `${root}/package.json` } } })); }}>
      <label className={styles.field}>Workspace root<input aria-label="Workspace root" value={root} onChange={(event) => setRoot(event.target.value)} /></label>
      <button type="submit">Save workspace root</button>
      <p className={styles.note}>Identity: {workspaceId}. Review tooling paths and API sources after a move; use CLI plan for existing files.</p>
    </form>}
    {app && applicationId && <>
      <form className={styles.stack} onSubmit={(event) => { event.preventDefault(); onEdit((current) => updateRepositoryUnits(current, applicationId, units.split(",").map((unit) => unit.trim()).filter(Boolean))); }}>
        <label className={styles.field}>Business units<input aria-label="Business units" value={units} onChange={(event) => setUnits(event.target.value)} /></label>
        <button type="submit">Save business units</button>
      </form>
      <RepositoryChoices inspection={inspection} onEdit={onEdit} />
      <JsonContractEditor label="Application contract" value={app} onSave={(value) => onEdit((current) => ({ ...current, applications: { ...current.applications, [applicationId]: value as RepositoryApplication } }))} />
      <JsonContractEditor label="Rule controls" value={app.rules} onSave={(value) => onEdit((current) => ({ ...current, applications: { ...current.applications, [applicationId]: { ...app, rules: value as RepositoryApplication["rules"] } } }))} />
    </>}
    {pkg && packageId && <RepositoryPackageEditor value={pkg} onSave={(value) => onEdit((current) => ({ ...current, packages: { ...current.packages, [packageId]: value } }))} />}
    {inspection.status === "repository" && <>
      <JsonContractEditor label="System API contracts" value={config.system ?? null} onSave={(value) => onEdit((current) => {
        if (value === null) { const { system: removed, ...withoutSystem } = current; void removed; return withoutSystem; }
        return { ...current, system: value as RepositorySystemConfig };
      })} />
      <JsonContractEditor label="Tooling configuration" value={config.tooling} onSave={(value) => onEdit((current) => ({ ...current, tooling: value as RepositoryModelConfig["tooling"] }))} />
    </>}
    <details className={styles.card}><summary>Activation, controls and execution</summary>
      <p>Activation establishes an obligation. Enabled, severity and exceptions control its execution independently. Inspection runs no checkers.</p>
      <ul>{inspection.ruleApplications.map((rule) => <li key={rule.id}><code>{rule.ruleId}</code> · activation: {rule.applicability} · {rule.controls.enabled ? "enabled" : "disabled"} · severity: {rule.controls.severity ?? "default"} · exceptions: {rule.controls.exceptions.join(", ") || "none"} · execution: {rule.execution.status}<br /><small>{rule.target.paths.join(", ")}</small></li>)}</ul>
    </details>
  </div>;
}
