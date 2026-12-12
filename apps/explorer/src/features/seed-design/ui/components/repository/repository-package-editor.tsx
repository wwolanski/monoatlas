import { renderPackageBlueprint } from "@monoatlas/analyzer/architecture";
import { useId, useState, type FormEvent, type ReactElement } from "react";

import { packageResponsibilities } from "@explorer/shared/ui/architecture/model/workspace-presentation.js";

import { repositoryPackageKinds } from "@explorer/features/seed-design/domain/repository-draft.js";
import styles from "@explorer/features/seed-design/ui/components/repository/repository-designer.module.css";

import type { PackageCapability, PackageContract, RepositoryPackage } from "@monoatlas/analyzer/architecture";

interface RepositoryPackageEditorProps {
  value: RepositoryPackage;
  section: "project" | "dependencies";
  onSave: (value: RepositoryPackage) => string | null | void;
}

const environments = { browser: "Browser", node: "Node.js", tooling: "Development tools" } satisfies Record<PackageCapability, string>;

export function RepositoryPackageEditor({ value, section, onSave }: RepositoryPackageEditorProps): ReactElement {
  const roleHint = useId();
  const distributionHint = useId();
  const [name, setName] = useState(value.name);
  const [kind, setKind] = useState<PackageContract["kind"] | "">(value.contract?.kind ?? "");
  const [distribution, setDistribution] = useState<PackageContract["distribution"]>(value.contract?.distribution ?? "publishable");
  const [capabilities, setCapabilities] = useState(value.capabilities);
  const [dependencies, setDependencies] = useState(value.policy.allowedDependencies?.join(", ") ?? "");
  const [unrestricted, setUnrestricted] = useState(value.policy.allowedDependencies === null);
  const [error, setError] = useState<string | null>(null);
  const changingKind = Boolean(kind && kind !== value.contract?.kind);
  const projectDirty = name !== value.name || changingKind || distribution !== (value.contract?.distribution ?? "publishable");
  const dependenciesDirty = capabilities.join("\0") !== value.capabilities.join("\0") || unrestricted !== (value.policy.allowedDependencies === null) || dependencies !== (value.policy.allowedDependencies?.join(", ") ?? "");
  const blueprintFor = (blueprint: PackageContract["kind"]) => renderPackageBlueprint({ name, blueprint, distribution, examples: false });
  const save = (event: FormEvent): void => {
    event.preventDefault();
    try {
      const blueprint = section === "project" && changingKind && kind ? blueprintFor(kind) : null;
      const issue = onSave(section === "project" ? { ...value, name,
        ...(blueprint ? { capabilities: blueprint.capabilities, contract: blueprint.contract } : value.contract ? { contract: { ...value.contract, distribution } } : {}),
        ...(blueprint ? { policy: { ...value.policy, layout: blueprint.policy.layout, layers: blueprint.policy.layers, sourceEntrypoints: blueprint.policy.sourceEntrypoints } } : {}) }
        : { ...value, capabilities, policy: { ...value.policy, allowedDependencies: unrestricted ? null : dependencies.split(",").map((entry) => entry.trim()).filter(Boolean) } });
      setError(issue || null);
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
  };
  return <section aria-label={section === "project" ? "Package project settings" : "Package dependency settings"}>
    <form className={styles.section} onSubmit={save}>
      {section === "project" && <label className={styles.field}>Package name<input required value={name} onChange={(event) => setName(event.target.value)} /></label>}
      {section === "project" && <label className={styles.field}>Package responsibility<select aria-label="Package responsibility" aria-describedby={roleHint} value={kind} onChange={(event) => {
        const next = event.target.value as PackageContract["kind"] | "";
        try {
          setCapabilities(next && next !== value.contract?.kind ? blueprintFor(next).capabilities : value.capabilities);
          setKind(next);
          setError(null);
        } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
      }}>{!value.contract && <option value="">Choose a responsibility…</option>}{repositoryPackageKinds().map((entry) => <option key={entry} value={entry}>{packageResponsibilities[entry].label}</option>)}</select>
        <small id={roleHint}>{kind ? packageResponsibilities[kind].description : "Choose how other workspaces will use this package."}</small>
      </label>}
      {section === "project" && kind && <label className={styles.field}>Distribution<select aria-label="Distribution" aria-describedby={distributionHint} value={distribution} onChange={(event) => setDistribution(event.target.value as PackageContract["distribution"])}>
        <option value="publishable">Built package</option><option value="source">Private source package</option>
      </select><small id={distributionHint}>{distribution === "publishable" ? "Consumers import the compiled files from dist/." : "Workspaces import TypeScript directly from src/."}</small></label>}
      {section === "project" && changingKind && <p className={styles.note}>Changing responsibility replaces public entries and default runtimes with the selected blueprint.</p>}
      {section === "dependencies" && <>
        <fieldset className={styles.checks}><legend>Supported runtimes</legend>{(Object.keys(environments) as PackageCapability[]).map((capability) => <label className={styles.check} key={capability}><input type="checkbox" checked={capabilities.includes(capability)} onChange={(event) => setCapabilities(event.target.checked ? [...capabilities, capability] : capabilities.filter((entry) => entry !== capability))} />{environments[capability]}</label>)}</fieldset>
        <label className={styles.check}><input type="checkbox" checked={unrestricted} onChange={(event) => setUnrestricted(event.target.checked)} />Allow any package dependency</label>
        {!unrestricted && <label className={styles.field}>Allowed dependency names<input value={dependencies} onChange={(event) => setDependencies(event.target.value)} placeholder="@example/contracts, @example/core" /><small>Comma-separated npm names. Leave empty to allow none.</small></label>}
      </>}
      {(section === "project" ? projectDirty : dependenciesDirty) && <button className={styles.save} type="submit">{section === "project" ? "Save package" : "Save dependencies and runtimes"}</button>}
      {error && <p role="alert">{error}</p>}
    </form>
  </section>;
}
