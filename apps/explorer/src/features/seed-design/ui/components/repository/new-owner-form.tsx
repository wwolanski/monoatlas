import { Button, Dialog, TextField } from "@radix-ui/themes";
import { Check, Folder } from "lucide-react";
import { useState, type FormEvent, type ReactElement } from "react";

import { workspaceKindLabels } from "@explorer/shared/ui/architecture/model/workspace-owners.js";
import { packageResponsibilities, workspacePresentation } from "@explorer/shared/ui/architecture/model/workspace-presentation.js";

import { addRepositoryApplication, addRepositoryPackage, repositoryPackageKinds, updateRepositoryUnits } from "@explorer/features/seed-design/domain/repository-draft.js";
import styles from "@explorer/features/seed-design/ui/components/repository/repository-workspace-controls.module.css";

import type { PackageContract, RepositoryModelConfig } from "@monoatlas/analyzer/architecture";

const kinds = ["react-client", "node-server", "package"] as const;
type NewOwnerKind = typeof kinds[number];

export function NewOwnerForm({ config, onCreate }: {
  config: RepositoryModelConfig;
  onCreate: (next: RepositoryModelConfig, path: string) => void;
}): ReactElement {
  const [kind, setKind] = useState<NewOwnerKind>("react-client");
  const [id, setId] = useState("");
  const [unit, setUnit] = useState("");
  const [blueprint, setBlueprint] = useState<PackageContract["kind"]>("pure");
  const [error, setError] = useState<string | null>(null);
  const root = (kind === "package" ? "packages/" : "apps/") + id.trim();
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const name = id.trim();
    try {
      let next = kind === "package" ? addRepositoryPackage(config, name, blueprint) : addRepositoryApplication(config, name, kind);
      if (kind !== "package" && unit.trim()) next = updateRepositoryUnits(next, name, [unit.trim()]);
      onCreate(next, root);
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
  };
  return <form className={styles.form} onSubmit={submit}>
    <fieldset className={styles.kindList}><legend className={styles.srOnly}>Workspace type</legend>
      {kinds.map((entry) => {
        const { icon: Icon, description } = workspacePresentation[entry];
        return <label key={entry} className={styles.kindOption} data-kind={entry}>
          <input type="radio" name="owner-kind" aria-label={workspaceKindLabels[entry]} value={entry} checked={kind === entry} onChange={() => { setKind(entry); setError(null); }} />
          <span className={styles.kindIcon}><Icon size={20} aria-hidden="true" /></span>
          <span><strong>{workspaceKindLabels[entry]}</strong><small>{description}</small></span>
          <span className={styles.indicator} aria-hidden="true">{kind === entry && <Check size={12} />}</span>
        </label>;
      })}
    </fieldset>
    {kind === "package" && <label className={styles.field}>Package responsibility
      <select aria-label="Package responsibility" className={styles.nativeSelect} value={blueprint} onChange={(event) => setBlueprint(event.target.value as PackageContract["kind"])}>
        {repositoryPackageKinds().map((entry) => <option key={entry} value={entry}>{packageResponsibilities[entry].label}</option>)}
      </select><small>{packageResponsibilities[blueprint].description}</small>
    </label>}
    <div className={styles.newOwnerFields}>
      <label className={styles.field}>Workspace ID<TextField.Root required pattern="[a-z][a-z0-9\-]*" aria-label="New owner ID" placeholder={kind === "package" ? "core" : kind === "node-server" ? "api" : "storefront"} value={id} onChange={(event) => setId(event.target.value)} /></label>
      {kind !== "package" && <label className={styles.field}>{kind === "react-client" ? "First feature" : "First module (optional)"}<TextField.Root required={kind === "react-client"} pattern="[a-z][a-z0-9\-]*" placeholder="orders" value={unit} onChange={(event) => setUnit(event.target.value)} /></label>}
    </div>
    {error && <p className={styles.error} role="alert">{error}</p>}
    <div className={styles.dialogFooter}><span className={styles.rootPreview}><Folder size={14} /><code>{root || "/"}</code></span><Dialog.Close><Button type="button" size="2" variant="soft" color="gray">Cancel</Button></Dialog.Close><Button size="2" type="submit" disabled={!id.trim() || kind === "react-client" && !unit.trim()}>Add</Button></div>
  </form>;
}
