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

type ScopeProps = { root: string; suiteCount: number; scope: TestingOwnerDeclaration; onEdit: RepositoryEditorActions["edit"] };
const choices = { managed: "Managed", unmanaged: "Unmanaged", "no-executable": "No executable tests" };

function ScopeForm({ scope, root, suiteCount, onEdit, close }: ScopeProps & { close: () => void }): ReactElement {
  const [roots, setRoots] = useState(scope.sourceRoots);
  const [testRoot, setTestRoot] = useState(scope.testRoot);
  const [management, setManagement] = useState(scope.management);
  const [reasons, setReasons] = useState<Record<string, string>>({ [scope.management]: scope.reason ?? "" });
  const reason = reasons[management] ?? "";
  const [error, setError] = useState<string | null>(null);
  const missing = management === "managed" && !suiteCount && roots.some((value) => value.trim());
  const conflict = management === "no-executable" && suiteCount > 0;
  const folder = root === "." ? testRoot : root + "/" + testRoot;
  const save = (event: FormEvent): void => {
    event.preventDefault();
    if (missing || conflict) return;
    const next = { ...scope, management, testRoot: testRoot.trim(), reason: reason.trim() || null,
      sourceRoots: roots.map((path) => path.trim()).filter(Boolean) };
    const issue = onEdit((config) => {
      const system = config.testingSystem!;
      return { ...config, testingSystem: { ...system, owners: system.owners.map((entry) => entry.owner === scope.owner ? next : entry) } };
    });
    if (issue) setError(issue);
    else close();
  };

  return <form className={styles.form} aria-label="Test scope" onSubmit={save} onChange={() => setError(null)}>
    <label className={styles.field}>How should MonoAtlas treat tests here?
      <select value={management} onChange={(event) => {
        const next = event.target.value as TestingOwnerDeclaration["management"];
        setManagement(next);
      }}>
        {schema.owners.items.properties.management.enum.map((value) => <option value={value} key={value}>{choices[value]}</option>)}
      </select>
      <small>{management === "managed" ? "Check the folder layout and associate source files with a test suite." : management === "unmanaged"
        ? "Keep the test definitions while another tool or team manages this workspace." : "Use for workspaces with no runnable tests, such as a package containing only types."}</small>
    </label>
    {missing && <p className={styles.error} role="status">Add a suite first. Managed workspaces with source folders need at least one.</p>}
    {conflict && <p className={styles.error} role="status">This scope has {suiteCount} {suiteCount === 1 ? "suite" : "suites"}. Switch to Unmanaged and remove the suites before choosing this mode.</p>}
    <label className={styles.field}>{management === "managed" ? "Reason (optional)" : "Reason"}<input required={management !== "managed"} value={reason}
      placeholder={management === "no-executable" ? "Only shared types live here" : management === "managed" ? "Why this scope is managed" : "Tests run in a separate build"}
      onChange={(event) => setReasons({ ...reasons, [management]: event.target.value })} />
      {management !== "managed" && <small>Explain why this workspace is outside managed checks.</small>}
    </label>
    <label className={styles.field}>Test folder<input required value={testRoot} readOnly={scope.owner === "repository"} onChange={(event) => setTestRoot(event.target.value)} />
      <small>{scope.owner === "repository" ? "Repository scenarios always live under tests/." : <>Tests belong in <code>{folder}/</code>. Keep this folder separate from source code.</>}</small>
    </label>
    {testRoot !== scope.testRoot && suiteCount > 0 && <p className={styles.note}>Review your suites’ file patterns after changing the folder. Existing patterns stay unchanged.</p>}
    <div><TestingListField label="Source folders" value={roots} onChange={setRoots} placeholder="src" />
      <p className={styles.note}>Add one folder of production code per row. Tests for <code>src</code> mirror its layout under <code>{folder}/src</code>.</p>
    </div>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    <div className={styles.actions}><Dialog.Close><Button type="button" variant="soft" color="gray">Cancel</Button></Dialog.Close><Button type="submit" disabled={missing || conflict}>Save test scope</Button></div>
  </form>;
}

export function TestingScopeDialog(props: ScopeProps): ReactElement {
  const [open, setOpen] = useState(false);
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger><button type="button" className={styles.edit} aria-label="Edit test scope" title="Edit test scope"><Pencil size={14} /></button></Dialog.Trigger>
    <Dialog.Content className={styles.dialog} maxWidth="530px">
      <div className={styles.dialogHeading}><Dialog.Title size="5" mb="0">Edit test scope</Dialog.Title>
        <Dialog.Close><IconButton variant="ghost" color="gray" aria-label="Close test scope editor"><X size={17} /></IconButton></Dialog.Close></div>
      <Dialog.Description size="2" color="gray">Choose which folders belong together. Paths start at <code>{props.root === "." ? "the repository root" : props.root}</code>.</Dialog.Description>
      <ScopeForm {...props} close={() => setOpen(false)} />
    </Dialog.Content>
  </Dialog.Root>;
}
