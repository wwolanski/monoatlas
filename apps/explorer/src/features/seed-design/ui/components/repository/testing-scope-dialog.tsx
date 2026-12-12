import { testingSystemConfigSchema } from "@monoatlas/analyzer/architecture";
import { Button, Dialog, IconButton } from "@radix-ui/themes";
import { Pencil, X } from "lucide-react";
import { useState, type FormEvent, type ReactElement } from "react";

import type { RepositoryEditorActions } from "@explorer/features/seed-design/application/state/store/seed-design-store.types.js";
import styles from "@explorer/features/seed-design/ui/components/repository/repository-tests.module.css";
import { TestingListField } from "@explorer/features/seed-design/ui/components/repository/testing-list-field.js";

import type { TestingOwnerDeclaration } from "@monoatlas/analyzer/architecture";

const schema = testingSystemConfigSchema.properties as {
  owners: { items: { properties: { management: { enum: TestingOwnerDeclaration["management"][] } } } };
};

type ScopeProps = { scope: TestingOwnerDeclaration; onEdit: RepositoryEditorActions["edit"] };
const choices = { managed: "Managed", unmanaged: "Unmanaged", "no-executable": "No executable tests" };

function ScopeForm({ scope, onEdit, close }: ScopeProps & { close: () => void }): ReactElement {
  const [roots, setRoots] = useState(scope.sourceRoots);
  const [testRoot, setTestRoot] = useState(scope.testRoot);
  const [management, setManagement] = useState(scope.management);
  const [reason, setReason] = useState(scope.reason ?? "");
  const [error, setError] = useState<string | null>(null);
  const save = (event: FormEvent): void => {
    event.preventDefault();
    const next = { ...scope, management, testRoot: testRoot.trim(), reason: reason.trim() || null,
      sourceRoots: roots.map((path) => path.trim()).filter(Boolean) };
    const issue = onEdit((config) => {
      const system = config.testingSystem!;
      return { ...config, testingSystem: { ...system, owners: system.owners.map((entry) => entry.owner === scope.owner ? next : entry) } };
    });
    if (issue) setError(issue);
    else close();
  };

  return <form className={styles.form} aria-label="Test scope" onSubmit={save}>
    <div className={styles.fieldPair}>
      <label className={styles.field}>Management<select value={management} onChange={(event) => setManagement(event.target.value as TestingOwnerDeclaration["management"])}>
        {schema.owners.items.properties.management.enum.map((value) => <option value={value} key={value}>{choices[value]}</option>)}
      </select></label>
      <label className={styles.field}>Test root<input required aria-label="Test root" value={testRoot} readOnly={scope.owner === "repository"} onChange={(event) => setTestRoot(event.target.value)} /></label>
    </div>
    <label className={styles.field}>{management === "managed" ? "Reason (optional)" : "Reason"}<input required={management !== "managed"} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
    <TestingListField label="Source roots" value={roots} onChange={setRoots} placeholder="src" />
    {error && <p role="alert" className={styles.error}>{error}</p>}
    <div className={styles.actions}><Dialog.Close><Button type="button" variant="soft" color="gray">Cancel</Button></Dialog.Close><Button type="submit" color="violet">Save test scope</Button></div>
  </form>;
}

export function TestingScopeDialog(props: ScopeProps): ReactElement {
  const [open, setOpen] = useState(false);
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger><button type="button" className={styles.edit} aria-label="Edit test scope" title="Edit test scope"><Pencil size={14} /></button></Dialog.Trigger>
    <Dialog.Content className={styles.dialog} maxWidth="480px">
      <div className={styles.dialogHeading}><Dialog.Title size="5" mb="0">Edit test scope</Dialog.Title>
        <Dialog.Close><IconButton variant="ghost" color="gray" aria-label="Close test scope editor"><X size={17} /></IconButton></Dialog.Close></div>
      <Dialog.Description size="2" color="gray">Set the directories relative to <code>{props.scope.owner}</code>.</Dialog.Description>
      <ScopeForm {...props} close={() => setOpen(false)} />
    </Dialog.Content>
  </Dialog.Root>;
}
