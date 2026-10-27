import { ArrowRightIcon, CheckCircledIcon, CodeIcon, Cross2Icon, DownloadIcon } from "@radix-ui/react-icons";
import { Button, Dialog, IconButton, SegmentedControl } from "@radix-ui/themes";
import { seedRuntimeCatalog, type SeedDesign, type SeedProject } from "@repoatlas/analyzer/architecture";
import { useState, type ReactElement } from "react";

import { CopyButton } from "@web/shared/ui/components/fields.js";

import styles from "@web/features/seed-design/ui/components/export/seed-dialog.module.css";
import { seedDesignCommand } from "@web/features/seed-design/ui/model/seed-command.js";
import type { SeedCommandMode } from "@web/features/seed-design/ui/model/seed-command.types.js";

interface SeedDialogProps { design: SeedDesign; project: SeedProject; disabled: boolean; }

export function SeedDialog({ design, project, disabled }: SeedDialogProps): ReactElement {
  const [mode, setMode] = useState<SeedCommandMode>("preview");
  const command = seedDesignCommand(design, mode);
  const runtime = seedRuntimeCatalog["react-vite"];
  const technicalEntries = project.entries.filter((entry) => entry.technical);
  const handleModeChange = (value: string): void => { if (value === "preview" || value === "generate") setMode(value); };
  const downloadDesign = (): void => {
    const blob = new Blob([`${JSON.stringify(design, null, 2)}\n`], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = "repoatlas-seed-design.json"; anchor.click();
    URL.revokeObjectURL(url);
  };
  return <Dialog.Root>
    <Dialog.Trigger><Button className={styles["seed-button"]} disabled={disabled}><CodeIcon />Preview seed<ArrowRightIcon /></Button></Dialog.Trigger>
    <Dialog.Content maxWidth="760px" className={styles.seedDialog}>
      <div className={styles.dialogHeading}><Dialog.Title>Start with this structure</Dialog.Title><Dialog.Close><IconButton color="gray" variant="ghost" aria-label="Close seed preview"><Cross2Icon /></IconButton></Dialog.Close></div>
      <Dialog.Description size="2" color="gray">This command carries every feature, preset, root and selection in the design document.</Dialog.Description>
      <SegmentedControl.Root aria-label="Seed command mode" value={mode} onValueChange={handleModeChange} className={styles["seed-mode"]}><SegmentedControl.Item value="preview">Preview changes</SegmentedControl.Item><SegmentedControl.Item value="generate">Generate files</SegmentedControl.Item></SegmentedControl.Root>
      <div className={styles["seed-export-actions"]}><CopyButton value={command} label="Copy complete command" /><Button size="1" variant="soft" color="gray" onClick={downloadDesign}><DownloadIcon />Download design JSON</Button></div>
      <div className={styles["code-block"]}><div className={styles["code-block-heading"]}><span>TERMINAL</span><CopyButton value={command} label="Copy command" /></div><pre><code data-testid="seed-command-preview">{command}</code></pre></div>
      <div className={styles["seed-checklist"]}><p><CheckCircledIcon />{mode === "preview" ? "Dry run shows the complete plan without writing." : "Creates exactly the files in the resolved project."}</p><p><CheckCircledIcon />The design JSON preserves names, local presets, optional folders and examples.</p></div>
      <section className={styles["seed-runtime-plan"]} aria-labelledby="seed-runtime-title">
        <h3 id="seed-runtime-title">Runnable runtime: {runtime.label}</h3>
        <p>{runtime.description} RepoAtlas exports the files and dependency versions; you run the installation and project commands yourself.</p>
        <div className={styles["seed-runtime-dependencies"]}><strong>Dependencies in this runtime</strong><code>{Object.entries(runtime.dependencies).map(([name, version]) => `${name}@${version}`).join(", ") || "None"}</code><strong>Development dependencies</strong><code>{Object.entries(runtime.devDependencies).map(([name, version]) => `${name}@${version}`).join(", ") || "None"}</code></div>
        <ol aria-label="Next project commands">
          <li><code>npm install</code></li>
          <li><code>npx playwright install chromium</code></li>
          <li><code>npm run dev</code></li>
          <li><code>npm test</code></li>
          <li><code>npm run build</code></li>
          <li><code>npm run check</code></li>
        </ol>
      </section>
      <section className={styles["seed-plan"]} aria-labelledby="seed-plan-title">
        <div className={styles["seed-plan-heading"]}><h3 id="seed-plan-title">Your project</h3><span>{project.entries.length} entries</span></div>
        <ul className={styles["seed-plan-list"]}>{project.entries.filter((entry) => !entry.technical).map((entry) => <li key={`${entry.owner}:${entry.path}`}>
          <div className={styles["seed-plan-path"]}><code>{entry.path}</code><span>{entry.contentKind === "base" ? "Required base file" : entry.contentKind === "starter" ? "Optional starter file" : entry.contentKind === "example" ? "Optional example file" : entry.kind}</span></div>
          {entry.content !== undefined && <details className={styles["seed-content-preview"]} data-testid="seed-content-preview"><summary>Preview full file content</summary><pre><code>{entry.content}</code></pre></details>}
        </li>)}</ul>
      </section>
      <details className={styles["seed-technical"]} open>
        <summary>Technical files <span>{technicalEntries.length}</span></summary>
        <p>Tool configuration and seed metadata are part of the same project plan.</p>
        <ul className={styles["seed-plan-list"]}>{technicalEntries.map((entry) => <li key={`${entry.owner}:${entry.path}`}>
          <div className={styles["seed-plan-path"]}><code>{entry.path}</code><span>{entry.kind}</span></div>
          {entry.content !== undefined && <details className={styles["seed-content-preview"]} data-testid="seed-content-preview"><summary>Preview full file content</summary><pre><code>{entry.content}</code></pre></details>}
        </li>)}</ul>
      </details>
    </Dialog.Content>
  </Dialog.Root>;
}
