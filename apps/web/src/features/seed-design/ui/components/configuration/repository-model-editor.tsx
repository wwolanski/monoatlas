import {
  createRepositoryDesign,
  createServerArchitecture,
  getRepositoryModelReference,
  inspectRepositoryModelPath,
  proposeRepositoryModelConversion,
  readRepositoryDesign,
} from "@repoatlas/analyzer/architecture";
import { useMemo, useState, type ReactElement } from "react";

import styles from "@web/features/seed-design/ui/components/configuration/repository-model-editor.module.css";

import type { RepositoryModelConfig, RepositoryModelReference, SeedProject } from "@repoatlas/analyzer/architecture";

interface RepositoryModelEditorProps {
  project: SeedProject;
}

interface DraftState {
  text: string;
  note: string | null;
}

interface ValidDraft {
  config: RepositoryModelConfig;
  reference: RepositoryModelReference;
}

function initialDraft(project: SeedProject): DraftState {
  const configEntry = project.entries.find(({ path }) => path === ".repoatlas/config.yaml");
  if (!configEntry?.content) return { text: "{}", note: "The current seed does not include a repository config entry to convert." };

  try {
    const source: unknown = JSON.parse(configEntry.content);
    const proposal = proposeRepositoryModelConversion(source);
    if (!proposal.candidate) {
      return {
        text: "{}",
        note: `The v1 config needs explicit ownership details before conversion: ${proposal.tasks.map(({ message }) => message).join(" ")}`,
      };
    }
    return { text: JSON.stringify(proposal.candidate, null, 2), note: "Draft proposed from the generated v1 repository config." };
  } catch (error) {
    return { text: "{}", note: `Could not prepare a v2 draft: ${error instanceof Error ? error.message : String(error)}` };
  }
}

function parseDraft(text: string): ValidDraft {
  const parsed: unknown = JSON.parse(text);
  const config = parsed && typeof parsed === "object" && "apiVersion" in parsed && parsed.apiVersion === "repoatlas.repository-design/v1"
    ? readRepositoryDesign(parsed)
    : parsed as RepositoryModelConfig;
  return { config, reference: getRepositoryModelReference(config) };
}

function ownerRows(reference: RepositoryModelReference): { kind: string; id: string; workspace: string; path: string; support: string }[] {
  const rows: { kind: string; id: string; workspace: string; path: string; support: string }[] = [
    { kind: "repository", id: "repository", workspace: "—", path: ".", support: "declared" },
  ];
  for (const app of reference.applications) {
    rows.push({ kind: "application", id: app.id, workspace: app.workspaceId, path: app.root, support: app.support });
    for (const unit of app.units) rows.push({ kind: unit.kind, id: `${app.id}/${unit.id}`, workspace: app.workspaceId, path: unit.path, support: app.support });
  }
  for (const pkg of reference.packages) rows.push({ kind: "package", id: pkg.id, workspace: pkg.workspaceId, path: pkg.root, support: "package policy" });
  for (const item of reference.unmanaged) rows.push({ kind: "unmanaged", id: item.id, workspace: item.workspaceId, path: item.root, support: item.reason });
  return rows;
}

function addServer(config: RepositoryModelConfig): RepositoryModelConfig {
  let id = "server";
  let suffix = 2;
  while (config.applications[id] || config.workspaces[id]) id = `server-${suffix++}`;
  const root = `services/${id}`;
  const next: RepositoryModelConfig = {
    ...config,
    workspaces: { ...config.workspaces, [id]: { root, manifest: `${root}/package.json` } },
    applications: {
      ...config.applications,
      [id]: { workspaceId: id, profile: { id: "node-server", version: 1 }, units: [], architecture: createServerArchitecture({ units: [] }), testing: null, scaffolding: null, rules: {} },
    },
  };
  getRepositoryModelReference(next);
  return next;
}

export function RepositoryModelEditor({ project }: RepositoryModelEditorProps): ReactElement {
  const [draft, setDraft] = useState(() => initialDraft(project));
  const [inspectionPath, setInspectionPath] = useState("");
  const parsed = useMemo(() => {
    try {
      return { value: parseDraft(draft.text), error: null };
    } catch (error) {
      return { value: null, error: error instanceof Error ? error.message : String(error) };
    }
  }, [draft.text]);
  const validDraft = parsed.value;
  const inspection = useMemo(() => {
    if (!validDraft || !inspectionPath.trim()) return null;
    try {
      return { value: inspectRepositoryModelPath(validDraft.config, inspectionPath.trim()), error: null };
    } catch (error) {
      return { value: null, error: error instanceof Error ? error.message : String(error) };
    }
  }, [inspectionPath, validDraft]);
  const exportHref = validDraft
    ? `data:application/json;charset=utf-8,${encodeURIComponent(`${JSON.stringify(createRepositoryDesign(validDraft.config), null, 2)}\n`)}`
    : undefined;

  return <details className={styles.editor}>
    <summary className={styles.summary}>Repository ownership</summary>
    <div className={styles.content}>
      <p className={styles.note}>Inspect declared client/server ownership here, or open the repository designer for multiple applications, packages, seed preview and imported evidence. Analysis is not run in the browser.</p>
      <a href="./structure.html?view=repository">Open repository designer</a>
      {draft.note && <p className={styles.note}>{draft.note}</p>}
      <label className={styles.field}>
        <span>Repository configuration</span>
        <textarea className={styles.textarea} aria-label="Repository configuration" spellCheck={false} value={draft.text} onChange={(event) => setDraft({ text: event.target.value, note: null })} />
      </label>
      {!validDraft ? <p className={styles.error} role="alert">{parsed.error}</p> : <>
        <p className={styles.note}>Valid repository model · {validDraft.reference.applications.length} applications · {validDraft.reference.packages.length} packages · analysis not run</p>
        <div className={styles.actions}>
          <button type="button" onClick={() => {
            try {
              const next = addServer(validDraft.config);
              setDraft({ text: JSON.stringify(next, null, 2), note: null });
            } catch (error) {
              setDraft((current) => ({ ...current, note: error instanceof Error ? error.message : String(error) }));
            }
          }}>Add server</button>
          {exportHref && <a className={styles.download} href={exportHref} download="repository-design.json">Export repository design</a>}
        </div>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead><tr><th>Owner</th><th>ID</th><th>Workspace</th><th>Path</th><th>Profile support</th></tr></thead>
            <tbody>{ownerRows(validDraft.reference).map((row) => <tr key={`${row.kind}:${row.id}`}><td>{row.kind}</td><td><code>{row.id}</code></td><td><code>{row.workspace}</code></td><td><code>{row.path}</code></td><td>{row.support}</td></tr>)}</tbody>
          </table>
        </div>
        {validDraft.reference.applications.filter((app) => app.server).map((app) => <details className={styles.tableWrap} key={`server:${app.id}`}>
          <summary>Server requirements · <code>{app.id}</code></summary>
          <p className={styles.note}>Ports-and-adapters activates the port dependency, technical API/storage, adapter privacy and adapter declaration requirements for each selected module. Controls can disable a requirement or set severity and exceptions independently.</p>
          {app.units.map((unit) => <section key={unit.id}>
            <h3><code>{unit.id}</code> · ports-and-adapters {app.server?.architecture.modules[unit.id]?.portsAndAdapters ? "enabled" : "disabled"}</h3>
            <ul>{Object.entries(app.server?.roles ?? {}).map(([role, directory]) => <li key={role}><code>{role}</code>: <code>{unit.path}/{directory}</code></li>)}</ul>
          </section>)}
          <ul>{app.server?.requirements.map((requirement) => <li key={requirement.id}>
            <code>{requirement.ruleId}</code> · {requirement.applicability} · {requirement.controls.enabled ? "enabled" : "disabled"} · severity {requirement.controls.severity ?? "default"}
            {requirement.controls.exceptions.length > 0 && <> · exceptions: <code>{requirement.controls.exceptions.join(", ")}</code></>}
            {requirement.target.paths.length > 0 && <> · <code>{requirement.target.paths.join(", ")}</code></>}
          </li>)}</ul>
        </details>)}
        <label className={styles.field}>
          <span>Repository inspection path</span>
          <input className={styles.input} aria-label="Repository inspection path" value={inspectionPath} onChange={(event) => setInspectionPath(event.target.value)} placeholder="apps/client/src/features/orders" />
        </label>
        {inspection && <pre className={styles.inspection} data-testid="repository-model-inspection">{JSON.stringify(inspection.error ? { error: inspection.error } : inspection.value, null, 2)}</pre>}
      </>}
    </div>
  </details>;
}
