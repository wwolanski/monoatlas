import { renderPackageBlueprint, repositoryModelConfigSchema } from "@repoatlas/analyzer/architecture";
import { useState, type ReactElement } from "react";

import { repositoryPackageKinds } from "@web/features/seed-design/domain/repository-draft.js";
import { JsonContractEditor } from "@web/features/seed-design/ui/components/repository/json-contract-editor.js";
import styles from "@web/features/seed-design/ui/components/repository/repository-designer.module.css";

import type { PackageCapability, PackageContract, RepositoryPackage } from "@repoatlas/analyzer/architecture";

interface RepositoryPackageEditorProps { value: RepositoryPackage; onSave: (value: RepositoryPackage) => void; }

export function RepositoryPackageEditor({ value, onSave }: RepositoryPackageEditorProps): ReactElement {
  const [name, setName] = useState(value.name);
  const [kind, setKind] = useState(value.contract?.kind ?? "pure");
  const [capabilities, setCapabilities] = useState(value.capabilities);
  const [dependencies, setDependencies] = useState(value.policy.allowedDependencies?.join(", ") ?? "");
  const [unrestricted, setUnrestricted] = useState(value.policy.allowedDependencies === null);
  const [error, setError] = useState<string | null>(null);
  const declaration = (repositoryModelConfigSchema as { properties: { packages: { additionalProperties: { properties: {
    capabilities: { items: { enum: PackageCapability[] } };
  } } } } }).properties.packages.additionalProperties.properties;
  return <section className={styles.stack} aria-label="Package editor">
    <h3>Package responsibilities and dependencies</h3>
    <form className={styles.stack} onSubmit={(event) => {
      event.preventDefault();
      try {
        const blueprint = value.contract && kind !== value.contract.kind ? renderPackageBlueprint({ name, blueprint: kind, distribution: value.contract.distribution, examples: false }) : null;
        onSave({ ...value, name, capabilities: blueprint?.capabilities ?? capabilities,
          ...(blueprint ? { contract: blueprint.contract } : {}), policy: { ...value.policy,
            ...(blueprint ? { layout: blueprint.policy.layout, layers: blueprint.policy.layers, sourceEntrypoints: blueprint.policy.sourceEntrypoints } : {}),
            allowedDependencies: unrestricted ? null : dependencies.split(",").map((entry) => entry.trim()).filter(Boolean) } });
        setError(null);
      } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    }}>
      <label className={styles.field}>Package name<input value={name} onChange={(event) => setName(event.target.value)} /></label>
      {value.contract && <label className={styles.field}>Package responsibility<select value={kind} onChange={(event) => setKind(event.target.value as PackageContract["kind"])}>{repositoryPackageKinds().map((entry) => <option key={entry}>{entry}</option>)}</select></label>}
      <fieldset><legend>Declared capabilities</legend>{declaration.capabilities.items.enum.map((capability) => <label className={styles.check} key={capability}><input type="checkbox" checked={capabilities.includes(capability)} onChange={(event) => setCapabilities(event.target.checked ? [...capabilities, capability] : capabilities.filter((entry) => entry !== capability))} />{capability}</label>)}</fieldset>
      <label className={styles.check}><input type="checkbox" checked={unrestricted} onChange={(event) => setUnrestricted(event.target.checked)} />Unrestricted package dependencies</label>
      <label className={styles.field}>Allowed dependency names<input value={dependencies} disabled={unrestricted} onChange={(event) => setDependencies(event.target.value)} placeholder="@example/contracts, @example/core" /></label>
      <button type="submit">Save package policy</button>
      {error && <p role="alert">{error}</p>}
      <p>Saving a different responsibility replaces public entries and capabilities with its standard blueprint. Use the full contract editor to retain custom entries. Capabilities describe runtime intent.</p>
    </form>
    <JsonContractEditor label="Package contract and dependencies" value={value} onSave={(candidate) => onSave(candidate as RepositoryPackage)} />
  </section>;
}
