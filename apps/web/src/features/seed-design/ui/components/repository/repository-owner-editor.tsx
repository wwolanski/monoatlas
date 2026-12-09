import { Button, Switch } from "@radix-ui/themes";
import { Folder } from "lucide-react";
import { useState, type ReactElement } from "react";

import { workspaceKindLabels } from "@web/shared/ui/architecture/model/workspace-owners.js";
import { workspacePresentation } from "@web/shared/ui/architecture/model/workspace-presentation.js";

import { updateRepositoryTestingOwner } from "@web/features/seed-design/domain/repository-testing-system.js";
import { relocateWorkspace } from "@web/features/seed-design/domain/workspace-location.js";
import { RepositoryChoices } from "@web/features/seed-design/ui/components/repository/repository-choices.js";
import styles from "@web/features/seed-design/ui/components/repository/repository-designer.module.css";
import { RepositoryPackageEditor } from "@web/features/seed-design/ui/components/repository/repository-package-editor.js";
import { RepositorySystemIntegrations } from "@web/features/seed-design/ui/components/repository/repository-system-integrations.js";
import { RepositoryUnitsEditor } from "@web/features/seed-design/ui/components/repository/repository-units-editor.js";

import type { RepositoryModelConfig, RepositoryModelInspection, RepositoryModelReference } from "@repoatlas/analyzer/architecture";
import type { WorkspaceOwner } from "@web/shared/ui/architecture/model/workspace-owner.types.js";

interface RepositoryOwnerEditorProps {
  config: RepositoryModelConfig;
  application?: RepositoryModelReference["applications"][number];
  owner: WorkspaceOwner;
  section?: string;
  inspection: RepositoryModelInspection;
  onSelect: (path: string) => void;
  onEdit: (update: (config: RepositoryModelConfig) => RepositoryModelConfig, path?: string) => string | null;
}

function ServerLoggingEditor({ application, onEdit }: Pick<RepositoryOwnerEditorProps, "application" | "onEdit">): ReactElement | null {
  if (!application || application.profile.id !== "node-server") return null;
  const server = application.server;
  if (!server) return null;
  const configApplication = application;
  const architecture = server.architecture;
  const initial = architecture.logging ?? { requests: false, redact: [] };
  return <ServerLoggingForm key={`${configApplication.id}:${JSON.stringify(initial)}`} applicationId={configApplication.id}
    requests={initial.requests} redact={initial.redact} onEdit={onEdit} />;
}

function ServerLoggingForm({ applicationId, requests, redact, onEdit }: {
  applicationId: string;
  requests: boolean;
  redact: readonly string[];
  onEdit: RepositoryOwnerEditorProps["onEdit"];
}): ReactElement {
  const [enabled, setEnabled] = useState(requests);
  const [paths, setPaths] = useState(redact.join("\n"));
  const [error, setError] = useState<string | null>(null);
  const save = (): void => {
    const redactionPaths = paths.split("\n").map((path) => path.trim()).filter(Boolean);
    setError(onEdit((config) => {
      const app = config.applications[applicationId];
      if (app?.architecture?.profile !== "module-layered") return config;
      return { ...config, applications: { ...config.applications, [applicationId]: { ...app,
        architecture: { ...app.architecture, logging: { requests: enabled, redact: redactionPaths } } } } };
    }));
  };
  return <section className={styles.section} aria-label="Request logging policy">
    <h3>Request logging</h3>
    <p className={styles.note}>This application policy records whether request logging is enabled and which paths are redacted. HTTP cannot be disabled while request logging is enabled.</p>
    <label className={styles.check}><Switch checked={enabled} aria-label="Log HTTP requests" onCheckedChange={setEnabled} />Log HTTP requests</label>
    <label className={styles.field}>Redaction paths<textarea rows={3} value={paths} placeholder="req.headers.authorization" onChange={(event) => setPaths(event.target.value)} />
      <small>Enter one structured log path per line.</small></label>
    {error && <p role="alert" className={styles.note}>{error}</p>}
    <Button size="1" variant="soft" onClick={save}>Save logging policy</Button>
  </section>;
}

function ClientTransportEditor({ config, application, onEdit }: Pick<RepositoryOwnerEditorProps, "config" | "application" | "onEdit">): ReactElement | null {
  if (!application || application.profile.id !== "react-client") return null;
  const apis = Object.entries(config.applications).filter(([, candidate]) => candidate.profile.id === "node-server");
  return <ClientTransportForm key={`${application.id}:${JSON.stringify(application.transport ?? null)}:${apis.map(([id]) => id).join(",")}`}
    application={application} apis={apis} onEdit={onEdit} />;
}

function ClientTransportForm({ application, apis, onEdit }: {
  application: NonNullable<RepositoryOwnerEditorProps["application"]>;
  apis: readonly [string, RepositoryModelConfig["applications"][string]][];
  onEdit: RepositoryOwnerEditorProps["onEdit"];
}): ReactElement {
  const [api, setApi] = useState(application.transport?.api ?? "");
  const [mode, setMode] = useState(application.transport?.mode ?? "");
  const [error, setError] = useState<string | null>(null);
  const save = (): void => {
    if (!api || !mode) { setError("Choose a server application and transport mode."); return; }
    setError(onEdit((config) => {
      const app = config.applications[application.id];
      if (!app || app.profile.id !== "react-client") return config;
      return { ...config, applications: { ...config.applications, [application.id]: { ...app, transport: { api, mode: mode as "proxy" | "cors" } } } };
    }));
  };
  return <section className={styles.section} aria-label="Client API transport">
    <h3>API transport</h3>
    <p className={styles.note}>Proxy uses the development server proxy. Direct CORS connects to the selected API and requires that server to allow this client origin.</p>
    <label className={styles.field}>API application<select value={api} disabled={!apis.length} onChange={(event) => setApi(event.target.value)}>
      <option value="">Select a server</option>{apis.map(([id]) => <option key={id} value={id}>{id}</option>)}</select></label>
    <label className={styles.field}>Connection mode<select value={mode} onChange={(event) => setMode(event.target.value)}>
      <option value="">Select a mode</option><option value="proxy">Development proxy</option><option value="cors">Direct CORS</option></select></label>
    {error && <p role="alert" className={styles.note}>{error}</p>}
    <Button size="1" variant="soft" disabled={!api || !mode || !apis.length} onClick={save}>Save transport</Button>
  </section>;
}

export function RepositoryOwnerEditor({ config, application: app, owner, section = "project", inspection, onEdit, onSelect }: RepositoryOwnerEditorProps): ReactElement {
  const { unitId } = inspection;
  const id = owner.id;
  const pkg = owner.kind === "package" ? config.packages[id] : undefined;
  const technical = owner.kind === "technical" ? config.technical?.[id] : undefined;
  const unmanaged = owner.kind === "unmanaged" ? config.unmanaged[id] : undefined;
  const workspaceId = app?.workspaceId ?? pkg?.workspaceId ?? technical?.workspaceId ?? unmanaged?.workspaceId;
  const workspace = workspaceId ? config.workspaces[workspaceId] : undefined;
  const [root, setRoot] = useState(workspace?.root ?? "");
  const [language, setLanguage] = useState(technical?.language ?? "");
  const [reason, setReason] = useState(technical?.reason ?? unmanaged?.reason ?? "");
  const Icon = workspacePresentation[owner.kind].icon;
  if (app?.profile.id === "node-server" && section === "api-operations") {
    return <RepositorySystemIntegrations system={config.system} applicationId={id} profile="server" />;
  }
  return <div className={styles.editor} data-owner-kind={owner.kind}>
    <header className={styles.ownerHeader}><span className={styles.ownerIcon}><Icon size={20} aria-hidden="true" /></span><div>
      <h2>{workspaceKindLabels[owner.kind]}</h2>
      <code>{owner.root}</code>
    </div></header>
    {app && section === "project" && <RepositoryUnitsEditor key={app.id} application={app} config={config} unitId={unitId} onEdit={onEdit} onSelect={onSelect} />}
    {app && section === "project" && <ServerLoggingEditor application={app} onEdit={onEdit} />}
    {app && section === "project" && <ClientTransportEditor config={config} application={app} onEdit={onEdit} />}
    {pkg && (section === "project" || section === "dependencies") && <RepositoryPackageEditor section={section} value={pkg} onSave={(value) => onEdit((current) => ({ ...current, packages: { ...current.packages, [id]: value } }))} />}
    {(technical || unmanaged) && section === "project" && <form className={styles.section} onSubmit={(event) => {
      event.preventDefault();
      onEdit((current) => technical ? { ...current, technical: { ...current.technical, [id]: { ...technical, reason: reason.trim(), language: language.trim() } } }
        : { ...current, unmanaged: { ...current.unmanaged, [id]: { ...current.unmanaged[id], reason: reason.trim() } } });
    }}>
      {technical && <label className={styles.field}>Language<input value={language} required onChange={(event) => setLanguage(event.target.value)} /></label>}
      <label className={styles.field}>{technical ? "Workspace purpose" : "Reason for exclusion"}<textarea rows={2} required value={reason} onChange={(event) => setReason(event.target.value)} /></label>
      <p className={styles.note}>{technical ? "Tracked in the architecture contract. Seeding this workspace is unavailable." : "RepoAtlas skips architecture checks here. A design containing this directory cannot be seeded."}</p>
      {(language !== (technical?.language ?? "") || reason !== (technical?.reason ?? unmanaged?.reason)) && <Button type="submit" size="1" variant="soft">Save changes</Button>}
    </form>}
    {workspace && workspaceId && section === "project" && <details className={styles.disclosure}><summary><Folder size={15} />Workspace location</summary>
      <form className={styles.section} onSubmit={(event) => {
        event.preventDefault();
        onEdit((current) => {
          const moved = relocateWorkspace(current, workspaceId, root);
          const testingOwner = app ? `application:${id}` as const : pkg ? `package:${id}` as const : technical ? `technical:${id}` as const : null;
          return testingOwner ? updateRepositoryTestingOwner(moved, { previousOwner: testingOwner, owner: testingOwner, previousRoot: workspace.root, root }) : moved;
        });

      }}><label className={styles.field}>Workspace root<input required value={root} onChange={(event) => setRoot(event.target.value)} /></label>
        <p className={styles.note}>Relative to the repository root.</p>
        {app && workspace.manifest && <p className={styles.note}>Package manifest <code>{workspace.manifest}</code></p>}
        <Button type="submit" size="1" variant="soft" disabled={root === workspace.root}>Save workspace root</Button>
      </form>
    </details>}
    {app?.profile.id === "react-client" && section === "decisions" && inspection.options && <RepositoryChoices inspection={inspection} onEdit={onEdit} />}
  </div>;
}
