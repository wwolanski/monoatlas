import { Power } from "lucide-react";
import { useState } from "react";

import { PathCode } from "@explorer/shared/ui/components/fields.js";
import { HelpButton } from "@explorer/shared/ui/components/help-button.js";

import { RuntimeFormDialog } from "@explorer/features/seed-design/ui/components/repository/server-runtime-dialog.js";
import { exportPattern, fieldText, workspaceFile } from "@explorer/features/seed-design/ui/components/repository/server-runtime-fields.js";
import styles from "@explorer/features/seed-design/ui/components/repository/server-runtime.module.css";

import type { ServerRuntimeBootstrap, ServerRuntimeEntry } from "@monoatlas/analyzer/architecture";
import type { ReactElement } from "react";

function StartupFields({ bootstrap, entry }: { bootstrap: ServerRuntimeBootstrap; entry: ServerRuntimeEntry }): ReactElement {
  const [named, setNamed] = useState(bootstrap.export !== null);
  const [exportName, setExportName] = useState(bootstrap.export ?? "start");
  return <>
    <label className={styles.field}>Startup file<input name="file" defaultValue={bootstrap.file} required /></label>
    <label className={styles.field}>How it starts<select value={named ? "named" : "top-level"} onChange={(event) => setNamed(event.target.value === "named")}>
      <option value="named">Call an exported function</option><option value="top-level">Run the file directly</option>
    </select></label>
    <p className={styles.hint}>{named ? "Another file calls the startup function by name." : "The work starts as soon as the file runs."}</p>
    {named && <label className={styles.field}>Startup export<input name="startupExport" value={exportName} pattern={exportPattern} required
      onChange={(event) => setExportName(event.target.value)} /></label>}
    <label className={styles.field}>Assembly export<input name="entryExport" defaultValue={entry.export} pattern={exportPattern} required /><small>Function to call from {entry.file}</small></label>
  </>;
}

export function ServerBackgroundStartup({ root, bootstrap, entry, onSave }: {
  root: string; bootstrap: ServerRuntimeBootstrap; entry: ServerRuntimeEntry;
  onSave: (bootstrap: ServerRuntimeBootstrap, entryExport: string) => string | null;
}): ReactElement {
  return <section className={styles.section} aria-label="Startup">
    <div className={styles.sectionHeading}><Power size={17} /><h3>Startup</h3>
      <HelpButton label="Help with startup" heading="Startup and assembly">The startup file calls the assembly function that registers jobs or consumers. It can run in the main server process or separately.</HelpButton>
    </div>
    <p className={styles.hint}>The startup file calls the assembly function to register the work. Use a separate startup file to run it independently.</p>
    <dl className={styles.details}>
      <div><dt>Startup file</dt><dd><PathCode path={workspaceFile(root, bootstrap.file)} /></dd></div>
      <div><dt>Startup export</dt><dd>{bootstrap.export ? <code>{bootstrap.export}</code> : "Runs the file directly"}</dd></div>
      <div><dt>Assembly export</dt><dd><code>{entry.export}</code></dd></div>
    </dl>
    <RuntimeFormDialog title="Edit startup" description={`Use a file path relative to ${root === "." ? "the repository root" : root}.`}
      action={{ label: "Edit startup", edit: true }} onSave={(fields) => onSave({
        file: fieldText(fields, "file"),
        export: fields.has("startupExport") ? fieldText(fields, "startupExport") : null,
      }, fieldText(fields, "entryExport"))}>
      <StartupFields bootstrap={bootstrap} entry={entry} />
    </RuntimeFormDialog>
  </section>;
}
