import { ChevronRight } from "lucide-react";


import { workspaceKindLabels } from "@explorer/shared/ui/architecture/model/workspace-owners.js";
import { Entity } from "@explorer/shared/ui/components/entity.js";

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
      <p className={styles.note}>Open an app or package to change its design. Use the plus button beside the workspace selector to add another.</p>
      <div className={styles.unitList}>{[...owners.values()].map(({ kind, id, root }) => {
        return <button type="button" className={styles.unitLink} key={root} onClick={() => onSelect(root)}>
          <Entity kind={kind} size={26} /><span>{id} · {workspaceKindLabels[kind]}</span><ChevronRight size={14} aria-hidden="true" />
        </button>;
      })}</div>
    </section>
    <div className={styles.advancedLabel}>Advanced configuration</div>
    <p className={styles.note}>These JSON declarations affect the entire project. Save a section to validate it against the rest of the design.</p>
    <JsonContractEditor help="Connect server operations to the contracts shared with clients. Use null when there are no shared contracts. The full system example includes a complete declaration." label="System API contracts" value={config.system ?? null} onSave={(value) => onEdit((current) => {
      const next = { ...current };
      if (value === null) delete next.system;
      else next.system = value as RepositorySystemConfig;
      return next;
    })} />
    <JsonContractEditor help="Set repository paths and shared tooling. For guided test file selection, open Tests and choose Discovery settings." label="Tooling configuration" value={config.tooling} onSave={(value) => onEdit((current) => ({ ...current, tooling: value as RepositoryModelConfig["tooling"] }))} />
  </div>;
}
