import { ArrowRightIcon, CheckCircledIcon, CodeIcon, Cross2Icon } from "@radix-ui/react-icons";
import { Button, Dialog, IconButton, SegmentedControl } from "@radix-ui/themes";
import { useState, type ReactElement } from "react";

import { CopyButton } from "@web/shared/ui/fields.js";

import { architectureRequirementsEnabled } from "@web/features/structure/domain/architecture-requirements.js";
import { baseline, catalog, decisions, extensions } from "@web/features/structure/ui/structure-model.js";

import type { ArchitectureSelections } from "@repoatlas/analyzer/architecture";

interface SeedDialogProps { featureName: string; options: ArchitectureSelections; disabled: boolean; }
type SeedMode = "preview" | "generate";

export function SeedDialog({ featureName, options, disabled }: SeedDialogProps): ReactElement {
  const [mode, setMode] = useState<SeedMode>("preview");
  const extensionArgs = extensions.filter(([id]) => options.extensions[id] !== baseline.extensions[id]).map(([id]) => `--extension ${id}=${options.extensions[id] ? "true" : "false"}`).join(" ");
  const decisionArgs = decisions.filter(([id, definition]) =>
    architectureRequirementsEnabled(definition.requires, options.extensions) && options.decisions[id] !== baseline.decisions[id],
  ).map(([id]) => `--decision ${id}=${options.decisions[id]}`).join(" ");
  const command = `repoatlas seed --architecture-version ${catalog.version} ${extensionArgs} ${decisionArgs} --feature ${featureName}${mode === "preview" ? " --dry-run" : ""}`;
  const handleModeChange = (value: string): void => {
    if (value === "preview" || value === "generate") setMode(value);
  };
  return <Dialog.Root>
    <Dialog.Trigger><Button className="seed-button" disabled={disabled}><CodeIcon />Preview seed<ArrowRightIcon /></Button></Dialog.Trigger>
    <Dialog.Content maxWidth="620px" className="seed-dialog">
      <div className="dialog-heading"><Dialog.Title>Start with this structure</Dialog.Title><Dialog.Close><IconButton color="gray" variant="ghost" aria-label="Close seed preview"><Cross2Icon /></IconButton></Dialog.Close></div>
      <Dialog.Description size="2" color="gray">Run this command in your new repository. Your selected decisions are included.</Dialog.Description>
      <SegmentedControl.Root aria-label="Seed command mode" value={mode} onValueChange={handleModeChange} className="seed-mode"><SegmentedControl.Item value="preview">Preview changes</SegmentedControl.Item><SegmentedControl.Item value="generate">Generate files</SegmentedControl.Item></SegmentedControl.Root>
      <div className="code-block"><div className="code-block-heading"><span>TERMINAL</span><CopyButton value={command} label="Copy command" /></div><pre><code>{command}</code></pre></div>
      <div className="seed-checklist"><p><CheckCircledIcon />{mode === "preview" ? "Dry run shows the file plan without writing." : "Creates folders, entrypoints and RepoAtlas configuration."}</p><p><CheckCircledIcon />Existing files are checked before any changes.</p></div>
      <p className="caption">A TypeScript foundation. Add your framework and build tool when you’re ready. Example nodes illustrate possible structure.</p>
    </Dialog.Content>
  </Dialog.Root>;
}
