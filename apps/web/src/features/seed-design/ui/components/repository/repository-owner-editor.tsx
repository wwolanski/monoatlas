import { validateRepositoryModelConfig } from "@monoatlas/analyzer/architecture";
import { Button } from "@radix-ui/themes";
import { Cable, Folder } from "lucide-react";
import { useState, type ReactElement } from "react";

import { workspaceKindLabels } from "@web/shared/ui/architecture/model/workspace-owners.js";
import { workspacePresentation } from "@web/shared/ui/architecture/model/workspace-presentation.js";

import { updateRepositoryTestingOwner } from "@web/features/seed-design/domain/repository-testing-system.js";
import { relocateWorkspace } from "@web/features/seed-design/domain/workspace-location.js";
import { RepositoryChoices } from "@web/features/seed-design/ui/components/repository/repository-choices.js";
import styles from "@web/features/seed-design/ui/components/repository/repository-designer.module.css";
import { RepositorySystemIntegrations } from "@web/features/seed-design/ui/components/repository/repository-system-integrations.js";
import { RepositoryUnitsEditor } from "@web/features/seed-design/ui/components/repository/repository-units-editor.js";

import type { RepositoryModelConfig, RepositoryModelInspection, RepositoryModelReference } from "@monoatlas/analyzer/architecture";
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

export function ClientTransportEditor({ config, application, onEdit }: Pick<RepositoryOwnerEditorProps, "config" | "application" | "onEdit">): ReactElement | null {
  if (!application || application.profile.id !== "react-client") return null;
  const apis = Object.entries(config.applications).filter(([, candidate]) => candidate.profile.id === "node-server");
  if (!apis.length) return null;
  return <ClientTransportForm key={`${application.id}:${JSON.stringify(application.transport ?? null)}:${apis.map(([id]) => id).join(",")}`}
    config={config} application={application} apis={apis} onEdit={onEdit} />;
}

function ClientTransportForm({ config, application, apis, onEdit }: {
  config: RepositoryModelConfig;
  application: NonNullable<RepositoryOwnerEditorProps["application"]>;
  apis: readonly [string, RepositoryModelConfig["applications"][string]][];
  onEdit: RepositoryOwnerEditorProps["onEdit"];
}): ReactElement {
  const [api, setApi] = useState(application.transport?.api ?? "");
  const [mode, setMode] = useState(application.transport?.mode ?? "");
  const [error, setError] = useState<string | null>(null);
  const change = (current: RepositoryModelConfig): RepositoryModelConfig => {
    const app = current.applications[application.id];
    if (!app || app.profile.id !== "react-client" || !api || (mode !== "proxy" && mode !== "cors")) return current;
    return { ...current, applications: { ...current.applications, [application.id]: { ...app, transport: { api, mode } } } };
  };
  const changed = api !== application.transport?.api || mode !== application.transport?.mode;
  const issue = changed && api && mode ? validateRepositoryModelConfig(change(config)).find(({ field }) =>
    field.startsWith(`applications.${application.id}.transport`)) : null;
  const requirement = issue?.code === "transport-cors-required" ? `Select the ${api} workspace. In Runtime, configure HTTP and enable CORS for this client’s origin. Then save the HTTP options.`
    : issue?.code === "transport-http-required" ? `Enable HTTP in the ${api} workspace under Runtime, or choose another server.` : issue?.message;
  return <section className={styles.connection} aria-label="Client API transport">
    <h3><Cable size={17} />API transport</h3>
    <p className={styles.note}>Choose how the browser reaches a server in this project.</p>
    <label className={styles.field}>API application<select value={api} disabled={!apis.length} onChange={(event) => { setError(null); setApi(event.target.value); }}>
      <option value="">Select a server</option>{apis.map(([id]) => <option key={id} value={id}>{id}</option>)}</select></label>
    <label className={styles.field}>Connection mode<select value={mode} onChange={(event) => { setError(null); setMode(event.target.value); }}>
      <option value="">Select a mode</option><option value="proxy">Development proxy</option><option value="cors">Direct CORS</option></select></label>
    <p className={styles.note}>{mode === "cors"
      ? "The browser calls the API directly. The server must allow requests from this client’s origin."
      : mode === "proxy" ? "The development server forwards requests to the API. The browser only contacts the development server."
      : "Use a proxy to forward requests during development or CORS to call the API directly."}</p>
    {error && <p role="alert" className={styles.problem}>{error}</p>}
    {requirement && <p className={styles.prerequisite} role="status">{requirement}</p>}
    <Button size="2" variant="soft" disabled={!api || !mode || !changed || Boolean(requirement)}
      onClick={() => setError(onEdit(change))}>Save transport</Button>
  </section>;
}

function testingOwnerFor(id: string, app: boolean, pkg: boolean, technical: boolean) {
  return app ? `application:${id}` as const : pkg ? `package:${id}` as const : technical ? `technical:${id}` as const : null;
}

function WorkspacePurposeForm({ technical, unmanaged, id, onEdit, language, setLanguage, reason, setReason }: {
  config: RepositoryModelConfig;
  technical: NonNullable<RepositoryModelConfig["technical"]>[string] | undefined;
  unmanaged: RepositoryModelConfig["unmanaged"][string] | undefined;
  id: string;
  onEdit: RepositoryOwnerEditorProps["onEdit"];
  language: string; setLanguage: (value: string) => void;
  reason: string; setReason: (value: string) => void;
}): ReactElement {
  return <form className={styles.section} onSubmit={(event) => {
      event.preventDefault();
      onEdit((current) => technical ? { ...current, technical: { ...current.technical, [id]: { ...technical, reason: reason.trim(), language: language.trim() } } }
        : { ...current, unmanaged: { ...current.unmanaged, [id]: { ...current.unmanaged[id], reason: reason.trim() } } });
    }}>
      {technical && <label className={styles.field}>Language<input placeholder="typescript" value={language} required onChange={(event) => setLanguage(event.target.value)} /></label>}
      <label className={styles.field}>{technical ? "Workspace purpose" : "Reason for exclusion"}<textarea rows={2} required placeholder={technical ? "Builds internal tools" : "Managed in a separate repository"} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
      <p className={styles.note}>{technical ? "Tracked in the architecture contract. Seeding this workspace is unavailable." : "MonoAtlas skips architecture checks here. A design containing this directory cannot be seeded."}</p>
      {(language !== (technical?.language ?? "") || reason !== (technical?.reason ?? unmanaged?.reason)) && <Button type="submit" size="1" variant="soft">Save changes</Button>}
    </form>;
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
  if (app?.profile.id === "react-client" && section === "decisions") {
    return <RepositoryChoices config={config} inspection={inspection} onEdit={onEdit} />;
  }
  if (pkg && section === "decisions") return <RepositoryChoices config={config} inspection={inspection} onEdit={onEdit} />;
  return <div className={styles.editor} data-owner-kind={owner.kind} data-tone={workspacePresentation[owner.kind].tone}>
    <header className={styles.ownerHeader}><span className={styles.ownerIcon}><Icon size={20} aria-hidden="true" /></span><div>
      <h2>{workspaceKindLabels[owner.kind]}</h2>
      <code>{owner.root}</code>
    </div></header>
    {app?.profile.id === "react-client" && section === "project" && <RepositoryUnitsEditor key={app.id} application={app} config={config} unitId={unitId} onEdit={onEdit} onSelect={onSelect} />}
    {app && section === "project" && <ClientTransportEditor config={config} application={app} onEdit={onEdit} />}
    {(technical || unmanaged) && section === "project" && <WorkspacePurposeForm config={config} technical={technical} unmanaged={unmanaged} id={id} onEdit={onEdit} language={language} setLanguage={setLanguage} reason={reason} setReason={setReason} /> }
    {workspace && workspaceId && section === "project" && <details open className={styles.disclosure}><summary><Folder size={15} />Workspace location</summary>
      <form className={styles.section} onSubmit={(event) => {
        event.preventDefault();
        onEdit((current) => {
          const moved = relocateWorkspace(current, workspaceId, root);
          const testingOwner = testingOwnerFor(id, Boolean(app), Boolean(pkg), Boolean(technical));
          return testingOwner ? updateRepositoryTestingOwner(moved, { previousOwner: testingOwner, owner: testingOwner, previousRoot: workspace.root, root }) : moved;
        });

      }}><label className={styles.field}>Workspace root<input required value={root} onChange={(event) => setRoot(event.target.value)} /></label>
        <p className={styles.note}>Choose the folder inside this repository. Changing it updates the paths in this design, including linked test suites.</p>
        {app && workspace.manifest && <p className={styles.note}>Package manifest <code>{workspace.manifest}</code></p>}
        <Button type="submit" size="1" variant="soft" disabled={root === workspace.root}>Save workspace root</Button>
      </form>
    </details>}
  </div>;
}
