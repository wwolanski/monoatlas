import { ArrowRightIcon, CheckCircledIcon, CodeIcon, Cross2Icon } from "@radix-ui/react-icons";
import { Button, Dialog, IconButton, SegmentedControl } from "@radix-ui/themes";
import { getArchitectureSeedPlan, type ArchitectureSelections, type DecisionReferenceArchitecture } from "@repoatlas/analyzer/architecture";
import { useState, type ReactElement } from "react";

import { CopyButton } from "@web/shared/ui/fields.js";

import { architectureRequirementsEnabled } from "@web/features/structure/domain/architecture-requirements.js";
import { baseline, decisions, extensions } from "@web/features/structure/ui/structure-model.js";

interface SeedDialogProps { featureName: string; options: ArchitectureSelections; reference: DecisionReferenceArchitecture; disabled: boolean; }
type SeedMode = "preview" | "generate";

export function SeedDialog({ featureName, options, reference, disabled }: SeedDialogProps): ReactElement {
  const [mode, setMode] = useState<SeedMode>("preview");
  const normalizedFeatureName = featureName.trim();
  const seedPlan = getArchitectureSeedPlan(reference);
  const extensionArgs = extensions.filter(([id]) => options.extensions[id] !== baseline.extensions[id]).map(([id]) => `--extension ${id}=${options.extensions[id] ? "true" : "false"}`).join(" ");
  const featurePresets = reference.presetRecord.filter((preset) => preset.owner === normalizedFeatureName && preset.source === "feature");
  const featureDecisions = reference.architecture.features[normalizedFeatureName]?.decisions ?? {};
  const profileDecisionIds = new Set(featurePresets.flatMap((preset) => Object.keys(preset.decisions)));
  const decisionArgs = decisions.filter(([id, definition]) =>
    architectureRequirementsEnabled(definition.requires, options.extensions) && options.decisions[id] !== baseline.decisions[id] &&
    !Object.hasOwn(featureDecisions, id) && !profileDecisionIds.has(id),
  ).map(([id]) => `--decision ${id}=${options.decisions[id]}`).join(" ");
  const presetArgs = featurePresets.map((preset) => `--preset ${preset.module}=${preset.preset}@${preset.version}`).join(" ");
  const featureDecisionArgs = Object.entries(featureDecisions).map(([id, value]) => `--decision ${id}=${value}`).join(" ");
  const command = ["repoatlas seed", extensionArgs, decisionArgs, `--feature ${normalizedFeatureName}`, presetArgs, featureDecisionArgs, mode === "preview" ? "--dry-run" : ""].filter(Boolean).join(" ");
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
      <section className="seed-plan" aria-labelledby="seed-plan-title">
        <div className="seed-plan-heading"><h3 id="seed-plan-title">Selected structure</h3><span>{seedPlan.entries.length} entries</span></div>
        <p className="seed-plan-note">Only the minimal structure selected by these decisions is created. Optional and example nodes remain visible in the full reference tree but are excluded from this seed.</p>
        <ul className="seed-plan-list">{seedPlan.entries.map((entry) => <li key={entry.path}>
          <div className="seed-plan-path"><code>{entry.path}</code><span>{entry.kind}</span></div>
          <p>{entry.reason.message}</p>
          {entry.provenance.length > 0 && <ul className="seed-plan-origins">{entry.provenance.map((origin, index) => <li key={`${entry.path}-${origin.kind}-${origin.id}-${index}`}>{origin.kind}: {origin.id}{"value" in origin && origin.value !== undefined ? ` = ${origin.value}` : ""}</li>)}</ul>}
        </li>)}</ul>
      </section>
      <p className="caption">Seed also writes RepoAtlas and TypeScript tool configuration, a public feature entry, and .gitkeep files for selected directories. It does not generate a runnable framework scaffold. Example nodes illustrate possible structure.</p>
    </Dialog.Content>
  </Dialog.Root>;
}
