import { ArrowRightIcon, DownloadIcon } from "@radix-ui/react-icons";
import { Button, Dialog, SegmentedControl } from "@radix-ui/themes";
import { PackageOpen } from "lucide-react";
import { useState, type ReactElement } from "react";

import { CopyButton } from "@web/shared/ui/components/fields.js";
import { DialogHeading } from "@web/shared/ui/components/view-heading.js";


import styles from "@web/features/seed-design/ui/components/export/seed-dialog.module.css";
import { seedDesignCommand } from "@web/features/seed-design/ui/model/seed-command.js";
import type { SeedCommandMode } from "@web/features/seed-design/ui/model/seed-command.types.js";

import type { RepositoryDesign, RepositorySeedProject } from "@repoatlas/analyzer/architecture";

interface SeedDialogProps { onOpenSeed?: (design: RepositoryDesign) => void; design: RepositoryDesign; project: RepositorySeedProject | null; disabled: boolean; }

export function SeedDialog({ design, project, disabled, onOpenSeed }: SeedDialogProps): ReactElement {
  return <Dialog.Root>
    <Dialog.Trigger><Button className={styles["seed-button"]} disabled={disabled || !project}><PackageOpen size={15} />Preview seed</Button></Dialog.Trigger>
    <Dialog.Content maxWidth="880px" className={styles.seedDialog}>
      {project && <SeedPreview design={design} project={project} onOpenSeed={onOpenSeed} />}
    </Dialog.Content>
  </Dialog.Root>;
}

function SeedPreview({ design, project, onOpenSeed }: Pick<SeedDialogProps, "design" | "onOpenSeed"> & { project: RepositorySeedProject }): ReactElement {
  const [mode, setMode] = useState<SeedCommandMode>("preview");
  const [handoffError, setHandoffError] = useState("");
  const command = seedDesignCommand(design, mode);
  const entries = project.entries;
  const technicalEntries = entries.filter((entry) => entry.technical);
  const applications = Object.entries(design.config.applications);
  const handleModeChange = (value: string): void => { if (value === "preview" || value === "generate") setMode(value); };
  const downloadDesign = (): void => {
    const blob = new Blob([`${JSON.stringify(design, null, 2)}\n`], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = "repository-design.json"; anchor.click();
    URL.revokeObjectURL(url);
  };
  return <>
    <DialogHeading title="Start with this structure" icon={<PackageOpen />} tone="iris" closeLabel="Close seed preview"
      description={`${entries.length} seed entries across ${applications.length} ${applications.length === 1 ? "application" : "applications"} and ${Object.keys(design.config.packages).length} packages.`} />
    <div className={styles.body}>
      <section className={styles.handoff} aria-label="Run in a local repository"><div>
        <strong>Preview in a local repository</strong><p>Open this design in Operations with dry run selected. Review the destination there before starting.</p></div>
        <div className={styles.handoffActions}>{onOpenSeed && <Button size="2" variant="soft" onClick={() => {
          try { onOpenSeed(design); }
          catch { setHandoffError("This tab could not transfer the design. Download the JSON and choose it in Operations."); }
        }}>Open in Operations<ArrowRightIcon /></Button>}
          <Button size="2" variant="soft" color="gray" onClick={downloadDesign}><DownloadIcon />Download design JSON</Button></div>
        {handoffError && <p role="alert">{handoffError}</p>}
      </section>
      <div className={styles.modeRow}><SegmentedControl.Root aria-label="Seed command mode" value={mode} onValueChange={handleModeChange}><SegmentedControl.Item value="preview">Preview changes</SegmentedControl.Item><SegmentedControl.Item value="generate">Generate files</SegmentedControl.Item></SegmentedControl.Root>
        <CopyButton value={command} label="Copy complete command" hint="Copy the shell command including your complete repository design" /></div>
      <p className={styles.modeHint}>{mode === "preview" ? "This command previews the complete seed without writing files." : "This command creates the projected files in the terminal’s working directory."}</p>
      <div className={styles["code-block"]}><pre aria-label="Seed command"><code data-testid="seed-command-preview">{command}</code></pre></div>
      <section className={styles["seed-runtime-plan"]} aria-labelledby="seed-runtime-title">
        <h3 id="seed-runtime-title">Repository seed</h3>

        <ul>{applications.map(([id, app]) => <li key={id}><strong>{id}</strong> · {app.profile.id === "react-client" ? "React + Vite + TypeScript" : "Node server"} · <code>{design.config.workspaces[app.workspaceId].root}</code></li>)}</ul>
        <p className={styles.fingerprint}>Projection fingerprint: <code data-testid="repository-seed-fingerprint">{project.fingerprint}</code></p>
        {project && <a download="repository-seed-preview.json" href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(project, null, 2))}`}>Export seed preview</a>}
        <details className={styles.nextSteps}><summary>After generating the seed</summary>
        <ol aria-label="Next project commands">
          <li><code>npm install</code></li>
          <li><code>npx playwright install chromium</code></li>
          <li><code>npm run dev</code></li>
          <li><code>npm test</code></li>
          <li><code>npm run build</code></li>
          <li><code>npm run check</code></li>
        </ol></details>
      </section>
      <section className={styles["seed-plan"]} aria-labelledby="seed-plan-title">
        <div className={styles["seed-plan-heading"]}><h3 id="seed-plan-title">Your project</h3><span>{entries.length} entries</span></div>
        <ul className={styles["seed-plan-list"]}>{entries.filter((entry) => !entry.technical).map((entry) => <li key={entry.path}>
          <div className={styles["seed-plan-path"]}><code>{entry.path}</code><span>{entry.kind}</span></div>
          {entry.content !== undefined && <details className={styles["seed-content-preview"]} data-testid="seed-content-preview"><summary>Preview full file content</summary><pre><code>{entry.content}</code></pre></details>}
        </li>)}</ul>
      </section>
      <details className={styles["seed-technical"]}>
        <summary>Technical files <span>{technicalEntries.length}</span></summary>
        <p>Tool configuration and seed metadata are part of the same project plan.</p>
        <ul className={styles["seed-plan-list"]}>{technicalEntries.map((entry) => <li key={entry.path}>
          <div className={styles["seed-plan-path"]}><code>{entry.path}</code><span>{entry.kind}</span></div>
          {entry.content !== undefined && <details className={styles["seed-content-preview"]} data-testid="seed-content-preview"><summary>Preview full file content</summary><pre><code>{entry.content}</code></pre></details>}
        </li>)}</ul>
      </details>
    </div>
  </>;
}
