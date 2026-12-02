import { testingSystemConfigSchema } from "@repoatlas/analyzer/architecture";
import { useState, type FormEvent, type ReactElement, type ReactNode } from "react";

import type { RepositoryEditorActions } from "@web/features/seed-design/application/state/store/seed-design-store.types.js";
import { declareTestingScope } from "@web/features/seed-design/domain/repository-testing-system.js";
import { JsonContractEditor } from "@web/features/seed-design/ui/components/repository/json-contract-editor.js";
import styles from "@web/features/seed-design/ui/components/repository/repository-designer.module.css";
import { TestingPlacement } from "@web/features/seed-design/ui/components/repository/testing-placement.js";
import { TestingSuites } from "@web/features/seed-design/ui/components/repository/testing-suites.js";
import { PackageTestingSettings, TestingTooling } from "@web/features/seed-design/ui/components/repository/testing-tooling.js";

import type { RepositoryModelConfig, RepositoryModelReference, TestingOwnerDeclaration, TestingOwnerReference } from "@repoatlas/analyzer/architecture";

type EditRepository = RepositoryEditorActions["edit"];

const ownerSchema = testingSystemConfigSchema.properties as {
  owners: { items: { properties: { management: { enum: TestingOwnerDeclaration["management"][] } } } };
};
const managementLabels = { managed: "Managed", unmanaged: "Unmanaged", "no-executable": "No executable tests" };
const policyLabels = { gates: "Test gates", requirements: "Behavior requirements", quarantine: "Quarantined cases", deviations: "Tracked deviations" } as const;

function TestScopeForm({ scope, onEdit }: { scope: TestingOwnerDeclaration; onEdit: EditRepository }): ReactElement {
  const [roots, setRoots] = useState(scope.sourceRoots.join("\n"));
  const [testRoot, setTestRoot] = useState(scope.testRoot);
  const [management, setManagement] = useState(scope.management);
  const [reason, setReason] = useState(scope.reason ?? "");
  const [error, setError] = useState<string | null>(null);
  const save = (event: FormEvent): void => {
    event.preventDefault();
    const next = { ...scope, management, testRoot: testRoot.trim(), reason: reason.trim() || null,
      sourceRoots: roots.split("\n").map((line) => line.trim()).filter(Boolean) };
    setError(onEdit((config) => {
      const system = config.testingSystem!;
      return { ...config, testingSystem: { ...system, owners: system.owners.map((entry) => entry.owner === scope.owner ? next : entry) } };
    }));
  };

  return <form className={styles.section} aria-label="Test scope" onSubmit={save}>
    <h3>Test scope <code>{scope.owner}</code></h3>
    <label className={styles.field}>Management<select value={management} onChange={(event) => setManagement(event.target.value as TestingOwnerDeclaration["management"])}>
      {ownerSchema.owners.items.properties.management.enum.map((value) => <option key={value} value={value}>{managementLabels[value]}</option>)}
    </select></label>
    {(management !== "managed" || reason) && <label className={styles.field}>Reason<input required={management !== "managed"} value={reason} onChange={(event) => setReason(event.target.value)} /></label>}
    <label className={styles.field}>Source roots<textarea aria-label="Source roots" rows={2} value={roots} onChange={(event) => setRoots(event.target.value)} />
      <small>Production directories relative to this owner, one per line.</small></label>
    <label className={styles.field}>Test root<input aria-label="Test root" required value={testRoot} readOnly={scope.owner === "repository"} onChange={(event) => setTestRoot(event.target.value)} />
      <small>{scope.owner === "repository" ? "The repository uses the root tests directory." : "Relative to the workspace. Suite file patterns are configured separately."}</small></label>
    {error && <p role="alert">{error}</p>}
    <button className={styles.save} type="submit">Save test scope</button>
  </form>;
}

export function RepositoryTests({ config, reference, owner, onEdit, children }: {
  config: RepositoryModelConfig; reference: RepositoryModelReference; owner: TestingOwnerReference; onEdit: EditRepository; children?: ReactNode;
}): ReactElement {
  const system = config.testingSystem;
  const scope = system?.owners.find((entry) => entry.owner === owner);
  const packageOwner = owner.startsWith("package:") ? config.packages[owner.slice("package:".length)] : undefined;
  return <div className={styles.editor}>
    {scope && system ? <>
      <TestScopeForm key={JSON.stringify(scope)} scope={scope} onEdit={onEdit} />
      <TestingPlacement reference={reference} system={system} owner={owner} />
      <TestingSuites config={config} owner={owner} onEdit={onEdit} />
    </> : <section className={styles.section}>
      <p>{system ? <>Use <code>tests/integration</code> for collaboration across owners and <code>tests/e2e</code> for repository-wide flows. Declare this scope to assign suites to the repository.</> : "This design has no testing system. Start with explicit workspace scopes, then add the suites each owner manages."}</p>
      <button type="button" className={styles.save} onClick={() => onEdit((current) => declareTestingScope(current, owner))}>{system ? "Declare repository test scope" : "Configure testing system"}</button>
    </section>}
    {owner === "repository" && <>
      <TestingTooling config={config} onEdit={onEdit} />
      {system && Object.entries(policyLabels).map(([field, label]) => {
        const key = field as keyof typeof policyLabels;
        return <JsonContractEditor key={key} label={label} value={system[key]} onSave={(value) => onEdit((current) => ({
          ...current, testingSystem: { ...current.testingSystem!, [key]: value },
        }))} />;
      })}
    </>}
    {packageOwner && <PackageTestingSettings config={config} packagePath={config.workspaces[packageOwner.workspaceId].root} onEdit={onEdit} />}
    {children}
  </div>;
}
