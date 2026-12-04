import { Button } from "@radix-ui/themes";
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
    {app && section === "project" && <RepositoryUnitsEditor key={app.id} application={app} unitId={unitId} onEdit={onEdit} onSelect={onSelect} />}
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
