import { Button, Dialog, IconButton, TextField } from "@radix-ui/themes";
import { ArrowRight, File, Folder, Search, X } from "lucide-react";
import { useRef } from "react";

import { Entity } from "@explorer/shared/ui/components/entity.js";

import styles from "@explorer/features/explorer/ui/components/overlays.module.css";
import { RuleReference } from "@explorer/features/explorer/ui/components/rule-reference.js";
import { useExplorer } from "@explorer/features/explorer/ui/hooks/ui-state/use-explorer.js";
import { searchRules } from "@explorer/features/explorer/ui/model/presentation.js";
import { selectCurrent } from "@explorer/features/explorer/ui/state/selectors/current.js";

import type { ReactElement } from "react";

function SearchResults({ feature }: { feature: string }): ReactElement {
  const { state, actions, project } = useExplorer();
  const results = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const term = state.query.trim().toLowerCase();
  const nodes = project.entries.filter(({ path }) => path.toLowerCase().includes(term)).slice(0, 7);
  const choices = selectCurrent(project, feature).filter(({ label, id }) => (label + " " + id).toLowerCase().includes(term)).slice(0, 8);
  const matches = searchRules(term).slice(0, 8);
  return <>
    <TextField.Root ref={input} onKeyDown={(event) => {
      if (event.key !== "ArrowDown" && event.key !== "Enter") return;
      const first = results.current?.querySelector("button");
      if (!first) return;
      event.preventDefault();
      if (event.key === "ArrowDown") first.focus();
      else first.click();
    }} size="3" aria-label="Search rules, files, settings" placeholder="Search rules, files, settings…" value={state.query}
      onChange={(event) => actions.update({ query: event.target.value })}><TextField.Slot><Search size={16} /></TextField.Slot></TextField.Root>
    <div ref={results} className={styles.results} onKeyDown={(event) => {
      if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
      const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
      const index = buttons.indexOf(event.target as HTMLButtonElement);
      event.preventDefault();
      if (index === 0 && event.key === "ArrowUp") input.current?.focus();
      else buttons[index + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
    }}>
      {choices.length > 0 && <h3>Configuration</h3>}
      {choices.map(({ id, label, owner, kind }) => <button key={id} aria-label={label} onClick={() => actions.configure(id, owner)}>
        <Entity kind={kind === "decision" ? kind : id} />{label}<small>{kind}</small></button>)}
      {nodes.length > 0 && <h3>Locations</h3>}
      {nodes.map(({ path, kind }) => <button key={path} onClick={() => actions.inspect(path)}>{kind === "file" ? <File size={16} /> : <Folder size={16} />}<code>{path}</code></button>)}
      {matches.length > 0 && <h3>Rules</h3>}
      {matches.map(({ code }) => <RuleReference key={code} code={code} />)}
      {!nodes.length && !choices.length && !matches.length && <p>No matches in this project or the library. Try a shorter search.</p>}
    </div>
  </>;
}

function Guide({ feature }: { feature: string }): ReactElement {
  const { project, actions } = useExplorer();
  const cache = selectCurrent(project, feature).find(({ id }) => id === "server-cache");
  const steps = [
    ["application", "Choose an application", "A project can contain a browser app, a server and shared packages. Select a workspace to see its settings."],
    ["extension", "Add a capability", "An extension gives the app a new ability. Server cache keeps a copy of data, so it needs Backend integration to fetch the original."],
    ["decision", "Decide how it works", "Open the gear to see what would change. With the cache enabled, you can choose how to mark stored data as out of date."],
    ["rule", "Follow a rule", "Rules describe what MonoAtlas can check. Select a folder and open Rules to see why each requirement matters."],
    ["target", "Find where it applies", "A rule application ties one requirement to a particular part of your project. Its settings and target paths explain what a future check will examine."],
  ];
  return <>
    <div className={styles.guide}>{steps.map(([kind, title, copy]) => <section key={kind}>
      <Entity kind={kind} size={36} /><div><h3>{title}</h3><p>{copy}</p></div></section>)}</div>
    {cache && <Button onClick={() => actions.configure(cache.id, cache.owner)}>Explore server cache<ArrowRight size={15} /></Button>}
  </>;
}

export function Overlays({ feature }: { feature: string }): ReactElement {
  const { state, actions } = useExplorer();
  if (!state.overlay) return <></>;
  const search = state.overlay === "search";
  return <Dialog.Root open onOpenChange={(open) => { if (!open) actions.update({ overlay: null }); }}>
    <Dialog.Content className={styles.dialog} maxWidth="590px" onOpenAutoFocus={(event) => {
      if (!search || !(event.target instanceof HTMLElement)) return;
      event.preventDefault();
      event.target.querySelector("input")?.focus();
    }}>
      <header><Dialog.Title>{search ? "Find in MonoAtlas" : "How the pieces fit together"}</Dialog.Title>
        <Dialog.Close><IconButton variant="ghost" color="gray" aria-label="Close"><X size={18} /></IconButton></Dialog.Close></header>
      <Dialog.Description>{search ? "Jump to a location, open a setting or read a rule." : "Your edits stay in this browser. Preview the seed to see the files you can download."}</Dialog.Description>
      {search ? <SearchResults feature={feature} /> : <Guide feature={feature} />}
    </Dialog.Content>
  </Dialog.Root>;
}
