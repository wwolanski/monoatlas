import { ArrowRightIcon, DownloadIcon } from "@radix-ui/react-icons";
import { Button, Dialog, SegmentedControl } from "@radix-ui/themes";
import { PackageOpen, Terminal } from "lucide-react";
import { useState, type ReactElement } from "react";

import { CopyButton } from "@web/shared/ui/components/fields.js";
import { DialogHeading } from "@web/shared/ui/components/view-heading.js";

import styles from "@web/features/seed-design/ui/components/export/seed-dialog.module.css";
import { SeedFiles } from "@web/features/seed-design/ui/components/export/seed-files.js";
import { seedDesignCommand } from "@web/features/seed-design/ui/model/seed-command.js";
import type { SeedCommandMode } from "@web/features/seed-design/ui/model/seed-command.types.js";

import type { RepositoryDesign, RepositorySeedProject } from "@repoatlas/analyzer/architecture";

interface SeedDialogProps { activeRoot?: string; selectedPath: string; onOpenSeed?: (design: RepositoryDesign) => void; design: RepositoryDesign; project: RepositorySeedProject | null; disabled: boolean; }

export function SeedDialog({ design, project, disabled, onOpenSeed, activeRoot, selectedPath }: SeedDialogProps): ReactElement {
  return <Dialog.Root>
    <Dialog.Trigger><Button className={styles["seed-button"]} disabled={disabled || !project}><PackageOpen size={15} />Preview seed</Button></Dialog.Trigger>
    <Dialog.Content maxWidth="880px" className={styles.seedDialog}>
      {project && <SeedPreview selectedPath={selectedPath} activeRoot={activeRoot} design={design} project={project} onOpenSeed={onOpenSeed} />}
    </Dialog.Content>
  </Dialog.Root>;
}

function SeedPreview({ design, project, onOpenSeed, activeRoot, selectedPath }: Pick<SeedDialogProps, "design" | "onOpenSeed" | "activeRoot" | "selectedPath"> & { project: RepositorySeedProject }): ReactElement {
  const [mode, setMode] = useState<SeedCommandMode>("preview");
  const [handoffError, setHandoffError] = useState("");
  const command = seedDesignCommand(design, mode);
  const entries = project.entries;
  const files = entries.filter((entry) => entry.kind === "file");
  const manifests = files.filter(({ path }) => path === "package.json" || path.endsWith("/package.json")).map(({ content, path }) => ({
    path, manifest: JSON.parse(content ?? "{}") as { name?: string; scripts?: Record<string, string>; devDependencies?: Record<string, string> },
  }));
  const scripts = manifests.find(({ path }) => path === "package.json")?.manifest.scripts ?? {};
  const workspace = manifests.find(({ path }) => path === `${activeRoot}/package.json`)?.manifest;
  const nextCommands = ["npm install", ...(manifests.some(({ manifest }) => manifest.devDependencies?.["@playwright/test"]) ? ["npx playwright install chromium"] : []),
    ...["dev", "test", "build", "check"].flatMap((name) => {
      const command = name === "test" ? "npm test" : `npm run ${name}`;
      if (Object.hasOwn(scripts, name)) return [command];
      return workspace?.name && Object.hasOwn(workspace.scripts ?? {}, name) ? [`${command} --workspace ${workspace.name}`] : [];
    })];
  const handleModeChange = (value: string): void => { if (value === "preview" || value === "generate") setMode(value); };
  const downloadDesign = (): void => {
    const blob = new Blob([`${JSON.stringify(design, null, 2)}\n`], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = "repository-design.json"; anchor.click();
    URL.revokeObjectURL(url);
  };
  return <>
    <DialogHeading title="Start with this structure" icon={<PackageOpen />} tone="iris" closeLabel="Close seed preview"
      description={`${files.length} files across ${Object.keys(design.config.workspaces).length} ${Object.keys(design.config.workspaces).length === 1 ? "workspace" : "workspaces"}`} />
    <div className={styles.body}>
      <SeedFiles initialPath={selectedPath} project={project} activeRoot={activeRoot} />
      <details className={styles.disclosure}><summary><Terminal size={15} aria-hidden="true" />Run from the terminal</summary>
      <div className={styles.modeRow}><SegmentedControl.Root aria-label="Seed command mode" value={mode} onValueChange={handleModeChange}><SegmentedControl.Item value="preview">Preview changes</SegmentedControl.Item><SegmentedControl.Item value="generate">Generate files</SegmentedControl.Item></SegmentedControl.Root>
        <CopyButton value={command} label="Copy complete command" hint="Copy the shell command including your complete repository design" /></div>
      <p className={styles.modeHint}>{mode === "preview" ? "This command previews the complete seed without writing files." : "This command creates the projected files in the terminal’s working directory."}</p>
      <div className={styles["code-block"]}><pre aria-label="Seed command"><code data-testid="seed-command-preview">{command}</code></pre></div>
      </details>
      <details className={styles.disclosure}><summary>After generating the seed</summary>
        <ol aria-label="Next project commands">{nextCommands.map((step) => <li key={step}><code>{step}</code></li>)}</ol>
      </details>
      <div className={styles.metadata}><span>Fingerprint <code title={project.fingerprint} data-testid="repository-seed-fingerprint">{project.fingerprint}</code></span>
        <a download="repository-seed-preview.json" href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(project, null, 2))}`}>Export seed preview</a>
      </div>
    </div>
    <footer className={styles.handoff}><Button size="2" variant="soft" color="gray" onClick={downloadDesign}><DownloadIcon />Download design JSON</Button>
      {onOpenSeed && <Button size="2" title="Review the destination and dry run in Operations" onClick={() => {
        try { onOpenSeed(design); }
        catch { setHandoffError("This tab could not transfer the design. Download the JSON and choose it in Operations."); }
      }}>Open in Operations<ArrowRightIcon /></Button>}
      {handoffError && <p role="alert">{handoffError}</p>}
    </footer>
  </>;
}
