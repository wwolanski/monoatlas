import { TextField } from "@radix-ui/themes";
import { inspectRepositoryModelPath, type RepositoryModelConfig, type RepositoryModelInspection } from "@repoatlas/analyzer/architecture";
import { useMemo, useState, type ReactElement } from "react";

import { PanelHeading, StatusBadge } from "@web/shared/ui/components/fields.js";

import styles from "@web/features/seed-design/ui/components/repository/repository-path-inspector.module.css";

interface RepositoryPathInspectorProps {
  config: RepositoryModelConfig;
  selectedPath: string;
}

function ownerLabel(inspection: RepositoryModelInspection): string {
  if (!inspection.owner) return "No declared owner";
  if (inspection.owner.kind === "application") return inspection.owner.applicationId;
  if (inspection.owner.kind === "business-unit") return `${inspection.owner.applicationId} / ${inspection.owner.unitId}`;
  if (inspection.owner.kind === "package") return inspection.owner.packageId;
  return "Repository";
}

export function RepositoryPathInspector({ config, selectedPath }: RepositoryPathInspectorProps): ReactElement {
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

  return <section className={styles.inspector} aria-label="Repository path inspector">
    <PanelHeading eyebrow="INSPECTOR" title="Repository path" />
    <label className={styles.field}>Repository inspection path
      <TextField.Root aria-label="Repository inspection path" size="2" variant="soft" value={path} onChange={(event) => setPath(event.target.value)} />
    </label>
    {result.error && <p className={styles.error} role="alert">{result.error}</p>}
    {inspection && <>
      <div className={styles.identity}>
        <h3>{ownerLabel(inspection)}</h3>
        <code>{inspection.path}</code>
        <dl>
          <div><dt>Profile</dt><dd>{inspection.profile?.id ?? (inspection.packageId ? "package" : inspection.status)}</dd></div>
          <div><dt>Role</dt><dd>{inspection.role ?? "none"}</dd></div>
          <div><dt>Status</dt><dd>{inspection.status}</dd></div>
          <div><dt>Analysis</dt><dd><StatusBadge tone="info">{inspection.analysis.status}</StatusBadge></dd></div>
        </dl>
      </div>

      <section className={styles.rules} aria-label="Rule application controls">
        <h3>Rule applications <span>{inspection.ruleApplications.length}</span></h3>
        {inspection.ruleApplications.length ? <ul>
          {inspection.ruleApplications.slice(0, 8).map((application) => <li key={application.id}>
            <code>{application.ruleId}</code>
            <span>{application.applicability} · {application.controls.enabled ? "enabled" : "disabled"} · {application.controls.severity}</span>
            {application.controls.exceptions.length > 0 && <small>Exceptions: {application.controls.exceptions.join(", ")}</small>}
          </li>)}
        </ul> : <p className={styles.muted}>No rule applications at this path.</p>}
        {inspection.ruleApplications.length > 8 && <p className={styles.muted}>Showing 8 of {inspection.ruleApplications.length} applications; expand the model for all details.</p>}
      </section>

      <details className={styles.jsonDisclosure}>
        <summary>Full inspection model</summary>
        <pre data-testid="repository-model-inspection"><code>{JSON.stringify(inspection, null, 2)}</code></pre>
      </details>
    </>}
  </section>;
}

