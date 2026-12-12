import { ChevronRight } from "lucide-react";


import { workspaceKindLabels } from "@explorer/shared/ui/architecture/model/workspace-owners.js";
import { workspacePresentation } from "@explorer/shared/ui/architecture/model/workspace-presentation.js";

import type { RepositoryEditorActions } from "@explorer/features/seed-design/application/state/store/seed-design-store.types.js";
import { JsonContractEditor } from "@explorer/features/seed-design/ui/components/repository/json-contract-editor.js";
import styles from "@explorer/features/seed-design/ui/components/repository/repository-designer.module.css";

import type { WorkspaceOwner } from "@explorer/shared/ui/architecture/model/workspace-owner.types.js";
import type { RepositoryModelConfig, RepositorySystemConfig } from "@monoatlas/analyzer/architecture";
import type { ReactElement } from "react";

export function RepositoryProject({ config, owners, onEdit, onSelect }: {
  config: RepositoryModelConfig;
  owners: ReadonlyMap<string, WorkspaceOwner>;
  onEdit: RepositoryEditorActions["edit"];
  onSelect: (path: string) => void;
}): ReactElement {
  return <div className={styles.editor}>
    <section className={styles.section} aria-label="Workspaces">
      <h3>Workspaces<span>{owners.size}</span></h3>
      <div className={styles.unitList}>{[...owners.values()].map(({ kind, id, root }) => {
        const Icon = workspacePresentation[kind].icon;
        return <button type="button" className={styles.unitLink} key={root} onClick={() => onSelect(root)}>
          <Icon size={15} aria-hidden="true" /><span>{id} · {workspaceKindLabels[kind]}</span><ChevronRight size={14} aria-hidden="true" />
        </button>;
      })}</div>
    </section>
    <JsonContractEditor label="System API contracts" value={config.system ?? null} onSave={(value) => onEdit((current) => {
      const next = { ...current };
      if (value === null) delete next.system;
      else next.system = value as RepositorySystemConfig;
      return next;
    })} />
    <JsonContractEditor label="Tooling configuration" value={config.tooling} onSave={(value) => onEdit((current) => ({ ...current, tooling: value as RepositoryModelConfig["tooling"] }))} />
  </div>;
}
