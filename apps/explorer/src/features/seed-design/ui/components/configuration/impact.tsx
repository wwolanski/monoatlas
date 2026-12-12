import { compareRuleApplications, isArchitectureDecisionVisible, resolveRuleApplications } from "@monoatlas/analyzer/architecture";
import { Button, Dialog, IconButton, Tooltip } from "@radix-ui/themes";
import { ArrowRight, ChevronDown, FolderTree, GitCompareArrows, Minus, Plus, ShieldCheck, Undo2, X } from "lucide-react";
import { useMemo, useState, type ReactElement } from "react";

import { catalog } from "@explorer/shared/ui/architecture/model/catalog-presentation.js";
import { Badge } from "@explorer/shared/ui/components/badge.js";
import { Entity } from "@explorer/shared/ui/components/entity.js";

import type { DesignSnapshot, RepositoryEditorState, SeedDesignChange } from "@explorer/features/seed-design/application/state/store/seed-design-store.types.js";
import styles from "@explorer/features/seed-design/ui/components/configuration/learn.module.css";
import { describeSeedEdit } from "@explorer/features/seed-design/ui/model/seed-edit-presentation.js";
import { workspaceChanges } from "@explorer/features/seed-design/ui/model/workspace-changes.js";

import type { RenderRuleReference } from "@explorer/shared/ui/rule-reference.types.js";
import type { SeedProject } from "@monoatlas/analyzer/architecture";

function settings(project: SeedProject) {
  const values = new Map<string, { id: string; label: string; value: string; owner: string }>();
  for (const reference of project.references) {
    for (const { id, enabled, owner } of reference.extensionRecord) {
      values.set([id, owner].join("/"), { id, label: catalog.extensions[id].label, value: enabled ? "On" : "Off", owner });
    }
    for (const { id, owner, active, value } of reference.decisionRecord) {
      const field = catalog.decisions[id];
      if (active && isArchitectureDecisionVisible(reference, id)) values.set([id, owner].join("/"), { id, label: field.label, value: field.options[value]?.label ?? value, owner });
    }
  }
  return values;
}

function compareSettings(before: SeedProject, after: SeedProject) {
  const left = settings(before), right = settings(after);
  return [...new Set([...left.keys(), ...right.keys()])].filter((key) => left.get(key)?.value !== right.get(key)?.value)
    .map((key) => ({ key, ...(right.get(key) ?? left.get(key))!, from: left.get(key)?.value ?? "Inactive", to: right.get(key)?.value ?? "Inactive" }));
}

function RuleImpact({ before, after, renderRuleReference }: { before: SeedProject; after: SeedProject; renderRuleReference?: RenderRuleReference }) {
  const impact = useMemo(() => {
    const diff = compareRuleApplications(resolveRuleApplications({ references: before.references }), resolveRuleApplications({ references: after.references }));
    return [["Activated", "emerald", diff.enable], ["Deactivated", "red", diff.disable], ["Changed", "blue", diff.change],
      ["Source changed", "violet", diff.originsOnly], ["Unresolved", "amber", diff.unresolved]] as const;
  }, [before, after]);
  const count = impact.reduce((sum, [, , items]) => sum + items.length, 0);
  return <details className={styles.disclosure}>
    <summary><ShieldCheck size={16} />Rule impact <span>{count}</span><ChevronDown size={15} /></summary>
    <p>{count ? "Each application connects a rule to the part of the project it governs." : "The same rules apply in the same way."} No checks have run.</p>
    {impact.map(([label, tone, items]) => items.map((item) => {
      const application = "after" in item ? item.after ?? item.before : item;
      if (!application) return null;
      return <div key={label + item.id} className={styles.rule}>
        <div><Badge tone={tone} variant="dot">{label}</Badge><Entity kind="target" size={20} />{application.owner === "repository" ? "Application" : application.owner}</div>
        {renderRuleReference?.(item.ruleId) ?? application.summary}
        {application.target.paths.length > 0 && <details><summary>{application.target.paths.length} target locations</summary>
          {application.target.paths.map((path) => <code key={path}>{path}</code>)}</details>}
      </div>;
    }))}
  </details>;
}

type Entries = readonly { path: string }[];

export function Impact({ before, after, renderRuleReference, from = before?.entries ?? [], to = after?.entries ?? [] }: {
  before?: SeedProject; after?: SeedProject; renderRuleReference?: RenderRuleReference; from?: Entries; to?: Entries;
}): ReactElement {
  const oldPaths = new Set(from.map(({ path }) => path)), newPaths = new Set(to.map(({ path }) => path));
  const added = [...newPaths].filter((path) => !oldPaths.has(path));
  const removed = [...oldPaths].filter((path) => !newPaths.has(path));
  const changes = before && after ? compareSettings(before, after) : [];
  return <div className={styles.impact}>
    {changes.map(({ key, id, label, owner, from, to }) => <div key={key} className={styles.diff}>
      <Entity kind={catalog.extensions[id] ? id : "decision"} size={26} />
      <div><strong>{label}</strong>{(after?.references.length ?? 0) > 1 && <small> · {owner}</small>}
        <div>{from}<ArrowRight size={13} /><b>{to}</b></div>
      </div>
    </div>)}
    <details className={styles.disclosure}>
      <summary><FolderTree size={16} />File tree <span>+{added.length} / −{removed.length}</span><ChevronDown size={15} /></summary>
      {!added.length && !removed.length && <p>All files and folders keep their paths.</p>}
      {added.map((path) => <code key={path}><Plus size={13} color="var(--green-11)" />{path}</code>)}
      {removed.map((path) => <code key={path}><Minus size={13} color="var(--red-11)" />{path}</code>)}
    </details>
    {before && after && <RuleImpact before={before} after={after} renderRuleReference={renderRuleReference} />}
  </div>;
}

export function EditHistory({ history, repository, project, undo, lastChange, renderRuleReference }: {
  history: readonly DesignSnapshot[]; repository: RepositoryEditorState; project: SeedProject; undo: () => void;
  lastChange: SeedDesignChange | null; renderRuleReference?: RenderRuleReference;
}): ReactElement | null {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState(false);
  const [comparedPath, setComparedPath] = useState(repository.selectedPath);
  if (comparedPath !== repository.selectedPath) {
    setComparedPath(repository.selectedPath);
    setOpen(false);
  }
  const previous = all ? history[0] : history.at(-1);
  const before = previous?.repository.config;
  const changes = useMemo(() => before ? workspaceChanges(before, repository.config) : [], [before, repository.config]);
  if (!previous) return null;
  const edit = describeSeedEdit(lastChange);
  const latest = changes.length === 1 ? changes[0] : null;
  const comparable = repository.clientEditable && previous.repository.clientEditable && previous.repository.activeApplicationId === repository.activeApplicationId;
  const stepBack = () => { setOpen(false); setAll(false); undo(); };
  return <div className={styles.history}>
    <Dialog.Root open={open} onOpenChange={(next) => { setOpen(next); if (!next) setAll(false); }}>
      <Dialog.Trigger><button aria-label={`Review changes (${history.length})`}><GitCompareArrows size={16} />
        <span role="status">{edit ? edit.label + " · " + edit.summary : latest && !all ? latest.owner + " · " + latest.label + " → " + latest.to : "Review project changes"}</span><strong>{history.length}</strong></button></Dialog.Trigger>
      {open && <Dialog.Content maxWidth="550px" data-expandable="">
        <div className={styles.title}><Entity kind="effect" size={34} /><Dialog.Title>Review changes</Dialog.Title>
          <Dialog.Close><IconButton variant="ghost" color="gray" aria-label="Close"><X size={17} /></IconButton></Dialog.Close></div>
        <Dialog.Description size="2" color="gray">Review server and package settings and file changes across the repository. Rule impact compares the selected client when both versions include it.</Dialog.Description>
        <div className={styles.period}>{["Last edit", history.length < 30 ? "Since opening" : "Last 30 edits"].map((label, index) =>
          <button key={label} aria-pressed={all === Boolean(index)} onClick={() => setAll(Boolean(index))}>{label}</button>)}</div>
        {!all && <h3>{edit?.label ?? "Repository settings"}</h3>}
        {changes.map(({ key, id, label, owner, from, to }) => <div key={key} className={styles.diff}>
          <Entity kind={id} size={26} />
          <div><strong>{label}</strong><small> · {owner}</small>
            <div>{from}<ArrowRight size={13} /><b>{to}</b></div>
          </div>
        </div>)}
        <Impact before={comparable ? previous.projection.project : undefined} after={comparable ? project : undefined}
          from={previous.repository.seedProject?.entries ?? []} to={repository.seedProject?.entries ?? []} renderRuleReference={renderRuleReference} />
        <Button mt="4" onClick={stepBack}><Undo2 size={15} />Undo last edit</Button>
      </Dialog.Content>}
    </Dialog.Root>
    <Tooltip content="Undo last edit"><IconButton variant="ghost" size="1" aria-label="Undo last edit" onClick={stepBack}><Undo2 size={15} /></IconButton></Tooltip>
  </div>;
}
