import { TextField } from "@radix-ui/themes";
import { inspectRepositoryModelPath, type RepositoryModelConfig, type RepositoryModelInspection } from "@repoatlas/analyzer/architecture";
import { useMemo, useState, type ReactElement } from "react";

import { workspaceKindLabels } from "@web/shared/ui/architecture/model/workspace-owners.js";
import { PanelHeading } from "@web/shared/ui/components/fields.js";

import styles from "@web/features/seed-design/ui/components/repository/repository-path-inspector.module.css";

interface RepositoryPathInspectorProps {
  config: RepositoryModelConfig;
  selectedPath: string;
}

function ownerLabel(inspection: RepositoryModelInspection): string {
  if (!inspection.owner) return inspection.workspaceId ?? "Repository files";
  if (inspection.owner.kind === "application") return inspection.owner.applicationId;
  if (inspection.owner.kind === "business-unit") return `${inspection.owner.applicationId} / ${inspection.owner.unitId}`;
  if (inspection.owner.kind === "package") return inspection.owner.packageId;
  if (inspection.owner.kind === "technical") return inspection.owner.technicalId;
  return "Repository";
}

export function RepositoryPathInspector({ config, selectedPath }: RepositoryPathInspectorProps): ReactElement {
  const [showModel, setShowModel] = useState(false);
  const [path, setPath] = useState(selectedPath);
  const [previousSelectedPath, setPreviousSelectedPath] = useState(selectedPath);
  if (selectedPath !== previousSelectedPath) {
    setPreviousSelectedPath(selectedPath);
    setPath(selectedPath);
  }

  const result = useMemo(() => {
    try {
      return { inspection: inspectRepositoryModelPath(config, path), error: null };
    } catch (failure) {
      return { inspection: null, error: failure instanceof Error ? failure.message : String(failure) };
    }
  }, [config, path]);
  const inspection = result.inspection;
  const kind = inspection?.profile?.id ?? (inspection?.packageId ? "package" : inspection?.owner?.kind === "technical" ? "technical" : inspection?.workspaceId ? "unmanaged" : null);

  return <section className={styles.inspector} aria-label="Repository path inspector">
    <PanelHeading title="Repository path" />
    <label className={styles.field}>Repository inspection path
      <TextField.Root aria-label="Repository inspection path" size="2" variant="soft" value={path} onChange={(event) => setPath(event.target.value)} />
    </label>
    {result.error && <p className={styles.error} role="alert">{result.error}</p>}
    {inspection && <>
      <div className={styles.identity}>
        <h3>{ownerLabel(inspection)}</h3>
        <dl>
          {kind && <div><dt>Type</dt><dd>{workspaceKindLabels[kind]}</dd></div>}
          {inspection.role && <div><dt>Role</dt><dd>{inspection.role}</dd></div>}
          {inspection.reason && <div><dt>Reason</dt><dd>{inspection.reason}</dd></div>}
        </dl>
      </div>

      <details className={styles.rules}><summary>Rule applications <span>{inspection.ruleApplications.length}</span></summary>
        {inspection.ruleApplications.length ? <ul>
          {inspection.ruleApplications.slice(0, 8).map((application) => <li key={application.id}>
            <code>{application.ruleId}</code>
            <span>{application.applicability} · {application.controls.enabled ? "enabled" : "disabled"} · {application.controls.severity}</span>
            {application.controls.exceptions.length > 0 && <small>Exceptions: {application.controls.exceptions.join(", ")}</small>}
          </li>)}
        </ul> : <p className={styles.muted}>No rule applications at this path.</p>}
        {inspection.ruleApplications.length > 8 && <p className={styles.muted}>Showing 8 of {inspection.ruleApplications.length} applications. Open the full model for details.</p>}
      </details>

      <details className={styles.jsonDisclosure} onToggle={(event) => setShowModel(event.currentTarget.open)}>
        <summary>Full inspection model</summary>
        {showModel && <pre data-testid="repository-model-inspection"><code>{JSON.stringify(inspection, null, 2)}</code></pre>}
      </details>
    </>}
  </section>;
}

