import { renderPackageBlueprint } from "@repoatlas/analyzer/architecture";
import { Braces, SlidersHorizontal } from "lucide-react";
import { useId, useState, type FormEvent, type ReactElement } from "react";

import { packageResponsibilities } from "@web/shared/ui/architecture/model/workspace-presentation.js";

import { repositoryPackageKinds } from "@web/features/seed-design/domain/repository-draft.js";
import { JsonContractEditor } from "@web/features/seed-design/ui/components/repository/json-contract-editor.js";
import styles from "@web/features/seed-design/ui/components/repository/repository-designer.module.css";

import type { PackageCapability, PackageContract, RepositoryPackage } from "@repoatlas/analyzer/architecture";

interface RepositoryPackageEditorProps { value: RepositoryPackage; onSave: (value: RepositoryPackage) => string | null | void; }

const environments = { browser: "Browser", node: "Node.js", tooling: "Development tools" } satisfies Record<PackageCapability, string>;

export function RepositoryPackageEditor({ value, onSave }: RepositoryPackageEditorProps): ReactElement {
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
  const dirty = name !== value.name || changingKind || distribution !== (value.contract?.distribution ?? "publishable") || capabilities !== value.capabilities || unrestricted !== (value.policy.allowedDependencies === null) || dependencies !== (value.policy.allowedDependencies?.join(", ") ?? "");
  const blueprintFor = (blueprint: PackageContract["kind"]) => renderPackageBlueprint({ name, blueprint, distribution, examples: false });
  const save = (event: FormEvent): void => {
    event.preventDefault();
    try {
      const blueprint = changingKind && kind ? blueprintFor(kind) : null;
      const issue = onSave({ ...value, name, capabilities,
        ...(blueprint ? { contract: blueprint.contract } : value.contract ? { contract: { ...value.contract, distribution } } : {}),
        policy: { ...value.policy,
          ...(blueprint ? { layout: blueprint.policy.layout, layers: blueprint.policy.layers, sourceEntrypoints: blueprint.policy.sourceEntrypoints } : {}),
          allowedDependencies: unrestricted ? null : dependencies.split(",").map((entry) => entry.trim()).filter(Boolean) } });
      setError(issue || null);
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
  };
  return <section aria-label="Package editor">
    <form className={styles.section} onSubmit={save}>
      <label className={styles.field}>Package name<input required value={name} onChange={(event) => setName(event.target.value)} /></label>
      <label className={styles.field}>Package responsibility<select aria-label="Package responsibility" aria-describedby={roleHint} value={kind} onChange={(event) => {
        const next = event.target.value as PackageContract["kind"] | "";
        try {
          setCapabilities(next && next !== value.contract?.kind ? blueprintFor(next).capabilities : value.capabilities);
          setKind(next);
          setError(null);
        } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
      }}>{!value.contract && <option value="">Choose a responsibility…</option>}{repositoryPackageKinds().map((entry) => <option key={entry} value={entry}>{packageResponsibilities[entry].label}</option>)}</select>
        <small id={roleHint}>{kind ? packageResponsibilities[kind].description : "Choose how other workspaces will use this package."}</small>
      </label>
      {kind && <label className={styles.field}>Distribution<select aria-label="Distribution" aria-describedby={distributionHint} value={distribution} onChange={(event) => setDistribution(event.target.value as PackageContract["distribution"])}>
        <option value="publishable">Built package</option><option value="source">Private source package</option>
      </select><small id={distributionHint}>{distribution === "publishable" ? "Consumers import the compiled files from dist/." : "Workspaces import TypeScript directly from src/."}</small></label>}
      {changingKind && <p className={styles.note}>Changing responsibility replaces public entries and capabilities with the selected blueprint.</p>}
      <details className={styles.disclosure}><summary><SlidersHorizontal size={15} />Dependencies and runtimes</summary><div className={styles.section}>
        <fieldset className={styles.checks}><legend>Supported runtimes</legend>{(Object.keys(environments) as PackageCapability[]).map((capability) => <label className={styles.check} key={capability}><input type="checkbox" checked={capabilities.includes(capability)} onChange={(event) => setCapabilities(event.target.checked ? [...capabilities, capability] : capabilities.filter((entry) => entry !== capability))} />{environments[capability]}</label>)}</fieldset>
        <label className={styles.check}><input type="checkbox" checked={unrestricted} onChange={(event) => setUnrestricted(event.target.checked)} />Allow any package dependency</label>
        {!unrestricted && <label className={styles.field}>Allowed dependency names<input value={dependencies} onChange={(event) => setDependencies(event.target.value)} placeholder="@example/contracts, @example/core" /><small>Comma-separated npm names. Leave empty to allow none.</small></label>}
      </div></details>
      {dirty && <button className={styles.save} type="submit">Save package policy</button>}
      {error && <p role="alert">{error}</p>}
    </form>
    <JsonContractEditor label="Package contract JSON" value={value} onSave={(candidate) => onSave(candidate as RepositoryPackage)} icon={<Braces size={15} />} />
  </section>;
}
