import { Button } from "@radix-ui/themes";
import { Folder, Settings2 } from "lucide-react";
import { useState, type ReactElement } from "react";

import { workspaceKindLabels } from "@web/shared/ui/architecture/model/workspace-owners.js";
import { workspacePresentation } from "@web/shared/ui/architecture/model/workspace-presentation.js";

import { updateRepositoryTestingOwner } from "@web/features/seed-design/domain/repository-testing-system.js";
import { relocateWorkspace } from "@web/features/seed-design/domain/workspace-location.js";
import { JsonContractEditor } from "@web/features/seed-design/ui/components/repository/json-contract-editor.js";
import { RepositoryApplicationContract } from "@web/features/seed-design/ui/components/repository/repository-application-contract.js";
import { RepositoryChoices } from "@web/features/seed-design/ui/components/repository/repository-choices.js";
import styles from "@web/features/seed-design/ui/components/repository/repository-designer.module.css";
import { RepositoryPackageEditor } from "@web/features/seed-design/ui/components/repository/repository-package-editor.js";
import { RepositoryUnitsEditor } from "@web/features/seed-design/ui/components/repository/repository-units-editor.js";

import type { RepositoryModelConfig, RepositoryModelInspection, RepositoryModelReference, RepositorySystemConfig } from "@repoatlas/analyzer/architecture";
import type { WorkspaceOwner } from "@web/shared/ui/architecture/model/workspace-owner.types.js";

interface RepositoryOwnerEditorProps {
  config: RepositoryModelConfig;
  reference: RepositoryModelReference;
  owner?: WorkspaceOwner;
  inspection: RepositoryModelInspection;
  onSelect: (path: string) => void;
  onEdit: (update: (config: RepositoryModelConfig) => RepositoryModelConfig, path?: string) => string | null;
}

export function RepositoryOwnerEditor({ config, reference, owner, inspection, onEdit, onSelect }: RepositoryOwnerEditorProps): ReactElement {
  const { unitId } = inspection;
  const app = reference.applications.find((entry) => owner?.root === entry.root);
  const id = owner?.id ?? "";
  const pkg = owner?.kind === "package" ? config.packages[id] : undefined;
  const technical = owner?.kind === "technical" ? config.technical?.[id] : undefined;
  const unmanaged = owner?.kind === "unmanaged" ? config.unmanaged[id] : undefined;
  const workspaceId = app?.workspaceId ?? pkg?.workspaceId ?? technical?.workspaceId ?? unmanaged?.workspaceId;
  const workspace = workspaceId ? config.workspaces[workspaceId] : undefined;
  const [root, setRoot] = useState(workspace?.root ?? "");
  const [language, setLanguage] = useState(technical?.language ?? "");
  const [reason, setReason] = useState(technical?.reason ?? unmanaged?.reason ?? "");
  const Icon = owner ? workspacePresentation[owner.kind].icon : Settings2;
  return <div className={styles.editor} data-owner-kind={owner?.kind}>
    <header className={styles.ownerHeader}><span className={styles.ownerIcon}><Icon size={20} aria-hidden="true" /></span><div>
      <h2>{owner ? workspaceKindLabels[owner.kind] : "Repository settings"}</h2>
      {owner && <code>{owner.root}</code>}
    </div></header>
    {app && <RepositoryUnitsEditor key={app.id} application={app} unitId={unitId} onEdit={onEdit} onSelect={onSelect} />}
    {pkg && <RepositoryPackageEditor value={pkg} onSave={(value) => onEdit((current) => ({ ...current, packages: { ...current.packages, [id]: value } }))} />}
    {(technical || unmanaged) && <form className={styles.section} onSubmit={(event) => {
      event.preventDefault();
      onEdit((current) => technical ? { ...current, technical: { ...current.technical, [id]: { ...technical, reason: reason.trim(), language: language.trim() } } }
        : { ...current, unmanaged: { ...current.unmanaged, [id]: { ...current.unmanaged[id], reason: reason.trim() } } });
    }}>
      {technical && <label className={styles.field}>Language<input value={language} required onChange={(event) => setLanguage(event.target.value)} /></label>}
      <label className={styles.field}>{technical ? "Workspace purpose" : "Reason for exclusion"}<textarea rows={2} required value={reason} onChange={(event) => setReason(event.target.value)} /></label>
      <p className={styles.note}>{technical ? "Tracked in the architecture contract. Seeding this workspace is unavailable." : "RepoAtlas skips architecture checks here. A design containing this directory cannot be seeded."}</p>
      {(language !== (technical?.language ?? "") || reason !== (technical?.reason ?? unmanaged?.reason)) && <Button type="submit" size="1" variant="soft">Save changes</Button>}
    </form>}
    {workspace && workspaceId && <details className={styles.disclosure}><summary><Folder size={15} />Workspace location</summary>
      <form className={styles.section} onSubmit={(event) => {
        event.preventDefault();
        onEdit((current) => {
          const moved = relocateWorkspace(current, workspaceId, root);
          const testingOwner = app ? `application:${id}` as const : pkg ? `package:${id}` as const : technical ? `technical:${id}` as const : null;
          return testingOwner ? updateRepositoryTestingOwner(moved, { previousOwner: testingOwner, owner: testingOwner, previousRoot: workspace.root, root }) : moved;
        });

      }}><label className={styles.field}>Workspace root<input required value={root} onChange={(event) => setRoot(event.target.value)} /></label>
        <p className={styles.note}>Relative to the repository root.</p>
        <Button type="submit" size="1" variant="soft" disabled={root === workspace.root}>Save workspace root</Button>
      </form>
    </details>}
    {app && <details className={styles.disclosure}><summary><Settings2 size={15} />Advanced settings</summary>{app.profile.id === "react-client" && <RepositoryChoices inspection={inspection} onEdit={onEdit} />}<RepositoryApplicationContract config={config} applicationId={app.id} onEdit={onEdit} /></details>}
    {!owner && <div className={styles.section}>
      <JsonContractEditor label="System API contracts" value={config.system ?? null} onSave={(value) => onEdit((current) => {
        if (value === null) { const { system: removed, ...withoutSystem } = current; void removed; return withoutSystem; }
        return { ...current, system: value as RepositorySystemConfig };
      })} />
      <JsonContractEditor label="Tooling configuration" value={config.tooling} onSave={(value) => onEdit((current) => ({ ...current, tooling: value as RepositoryModelConfig["tooling"] }))} />
    </div>}
  </div>;
}
