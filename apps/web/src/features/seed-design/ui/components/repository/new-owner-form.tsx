import { Button, Dialog, TextField } from "@radix-ui/themes";
import { Check, FolderTree, Plus } from "lucide-react";
import { useState, type FormEvent, type ReactElement } from "react";

import { workspaceKindLabels } from "@web/shared/ui/architecture/model/workspace-owners.js";
import { packageResponsibilities, workspacePresentation } from "@web/shared/ui/architecture/model/workspace-presentation.js";
import { Entity } from "@web/shared/ui/components/entity.js";

import { featureNameError } from "@web/features/seed-design/domain/feature-name.js";
import { addRepositoryApplication, addRepositoryPackage, repositoryPackageKinds, updateRepositoryUnits } from "@web/features/seed-design/domain/repository-draft.js";
import styles from "@web/features/seed-design/ui/components/repository/repository-workspace-controls.module.css";

import type { AuthoredRepositoryConfigV4, PackageContract, RepositoryModelConfig } from "@monoatlas/analyzer/architecture";

const kinds = ["react-client", "node-server", "package"] as const;
type NewOwnerKind = typeof kinds[number];

const purpose = {
  "react-client": "Build screens people use in a browser, like a shop or dashboard.",
  "node-server": "Handle requests or run background work, like sending receipts.",
  package: "Share code across apps, like price calculations or API types.",
};
const suggestions = { "react-client": "storefront", "node-server": "api", package: "core" };

function workspaceIdError(config: RepositoryModelConfig, kind: NewOwnerKind, name: string): string | null {
  if (!name) return "Enter a short name for this folder.";
  if (!/^[a-z][a-z0-9-]*$/.test(name)) return "Start with a lowercase letter. Use lowercase letters, digits and hyphens.";
  if (["constructor", "prototype", "repository"].includes(name)) return "This name is reserved. Choose another name.";
  const root = (kind === "package" ? "packages/" : "apps/") + name;
  return Object.hasOwn(config.workspaces, name) || Object.hasOwn(kind === "package" ? config.packages : config.applications, name) ||
    Object.values(config.workspaces).some((entry) => entry.root.toLowerCase() === root)
    ? "This name is taken. Choose another name to keep the folders separate." : null;
}

function suggest(config: RepositoryModelConfig, kind: NewOwnerKind): string {
  const name = suggestions[kind];
  let candidate = name;
  for (let index = 2; workspaceIdError(config, kind, candidate); index++) candidate = name + "-" + index;
  return candidate;
}

export function NewOwnerForm({ config, packageDefaults, onCreate }: {
  config: RepositoryModelConfig;
  packageDefaults?: AuthoredRepositoryConfigV4["defaults"]["package"];
  onCreate: (next: RepositoryModelConfig, path: string) => void;
}): ReactElement {
  const [kind, setKind] = useState<NewOwnerKind>("react-client");
  const [drafts, setDrafts] = useState(() => Object.fromEntries(kinds.map((key) => [key, { id: suggest(config, key), unit: "orders" }])));
  const [blueprint, setBlueprint] = useState<PackageContract["kind"]>("pure");
  const [error, setError] = useState<string | null>(null);
  const draft = drafts[kind];
  const change = (patch: Partial<typeof draft>) => {
    setDrafts({ ...drafts, [kind]: { ...draft, ...patch } });
    setError(null);
  };
  const client = kind === "react-client";
  const pkg = kind === "package";
  const name = draft.id.trim();
  const unit = draft.unit.trim();
  const root = (pkg ? "packages/" : "apps/") + name;
  const nameError = workspaceIdError(config, kind, name);
  const unitError = pkg || (!client && !unit) ? null : client && !unit ? "Give the first feature a name, such as orders."
    : featureNameError(unit, []) ?? (!/^[a-z][a-z0-9-]*$/.test(unit) ? "Use lowercase letters, numbers and hyphens, like order-history." : null);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (nameError || unitError) return;
    try {
      let next = pkg ? addRepositoryPackage(config, name, blueprint, packageDefaults) : addRepositoryApplication(config, name, kind);
      if (!pkg && unit) next = updateRepositoryUnits(next, name, [unit]);
      onCreate(next, root);
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
  };
  return <form className={styles.form} onSubmit={submit} noValidate>
    <fieldset className={styles.kindList}><legend className={styles.srOnly}>Workspace type</legend>
      {kinds.map((entry) => <label key={entry} className={styles.kindOption} data-kind={entry} data-tone={workspacePresentation[entry].tone}>
        <input type="radio" name="owner-kind" aria-label={workspaceKindLabels[entry]} aria-describedby={"purpose-" + entry} value={entry}
          checked={kind === entry} onChange={() => { setKind(entry); setError(null); }} />
        <Entity kind={entry} size={34} />
        <strong>{workspaceKindLabels[entry]}</strong>
        <small id={"purpose-" + entry}>{purpose[entry]}</small>
        <span className={styles.indicator} aria-hidden="true">{kind === entry && <Check size={12} />}</span>
      </label>)}
    </fieldset>
    <div className={styles.newOwnerFields}>
      <div className={styles.field}>
        <label htmlFor="new-workspace">{pkg ? "Package" : "Application"} name</label>
        <TextField.Root id="new-workspace" required aria-describedby="workspace-name-help" aria-invalid={Boolean(nameError)}
          value={draft.id} onFocus={(event) => event.target.select()} onChange={(event) => change({ id: event.target.value })} />
        <small id="workspace-name-help" role={nameError ? "alert" : undefined}>{nameError ?? "Used for the folder and workspace ID. Choose a short name like " + (pkg ? "shared-math." : client ? "customer-portal." : "orders-api.")}</small>
      </div>
      {pkg ? <div className={styles.field}><label htmlFor="new-package-kind">What will it share?</label>
        <select id="new-package-kind" aria-describedby="package-purpose" className={styles.nativeSelect} value={blueprint}
          onChange={(event) => { setBlueprint(event.target.value as PackageContract["kind"]); setError(null); }}>
          {repositoryPackageKinds().map((entry) => <option key={entry} value={entry}>{packageResponsibilities[entry].label}</option>)}
        </select><small id="package-purpose">{packageResponsibilities[blueprint].description}</small>
      </div> : <div className={styles.field}>
        <label htmlFor="new-unit">{client ? "First feature" : "First module (optional)"}</label>
        <TextField.Root id="new-unit" required={client} aria-invalid={Boolean(unitError)} aria-describedby="new-unit-help" value={draft.unit}
          onFocus={(event) => event.target.select()} onChange={(event) => change({ unit: event.target.value })} />
        <small id="new-unit-help" role={unitError ? "alert" : undefined}>{unitError ?? (client
          ? "One task people can do, like browsing orders. Each feature gets its own folder."
          : "One area the server handles, like orders. Clear this field to add modules later.")}</small>
      </div>}
    </div>
    {!nameError && !unitError && <div className={styles.rootPreview} role="status"><FolderTree size={19} />
      <div><strong>In your project</strong><code>{root}/{!pkg && unit ? "src/" + (client ? "features/" : "modules/") + unit + "/" : ""}</code>
        <small>{pkg ? "Other workspaces can import @example/" + name + ". Review its public files in the Project tab."
          : client ? "Open the new client to choose its features and extensions." : "Open Runtime to add HTTP, scheduled jobs or workers."}</small></div>
    </div>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    <div className={styles.dialogFooter}><span>Only your browser project changes.</span>
      <Dialog.Close><Button type="button" size="2" variant="soft" color="gray">Cancel</Button></Dialog.Close>
      <Button size="2" type="submit" disabled={Boolean(nameError || unitError)}><Plus size={15} />Add {pkg ? "package" : client ? "client" : "server"}</Button>
    </div>
  </form>;
}
