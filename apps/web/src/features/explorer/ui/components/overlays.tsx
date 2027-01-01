import { Button, Dialog, IconButton, TextField } from "@radix-ui/themes";
import { ArrowRight, Search, X } from "lucide-react";
import { useRef } from "react";

import { Entity } from "@web/shared/ui/components/entity.js";
import { StructureIcon } from "@web/shared/ui/components/structure-icon.js";

import styles from "@web/features/explorer/ui/components/overlays.module.css";
import { RuleReference } from "@web/features/explorer/ui/components/rule-reference.js";
import { useExplorer } from "@web/features/explorer/ui/hooks/ui-state/use-explorer.js";
import { searchRules } from "@web/features/explorer/ui/model/presentation.js";
import { selectCurrent } from "@web/features/explorer/ui/state/selectors/current.js";

import type { ReactElement } from "react";

function SearchResults({ feature }: { feature: string }): ReactElement {
  const { state, actions, project, repository } = useExplorer();
  const results = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const term = state.query.trim().toLowerCase();
  const nodes = project.entries.filter(({ path }) => path.toLowerCase().includes(term)).slice(0, 7);
  const choices = selectCurrent(project, feature, repository.inspection).filter(({ label, id }) => (label + " " + id).toLowerCase().includes(term)).slice(0, 8);
  const matches = searchRules(term).slice(0, 8);
  const count = matches.length + choices.length + nodes.length;
  return <>
    <TextField.Root ref={input} onKeyDown={(event) => {
      if (event.key !== "ArrowDown" && event.key !== "Enter") return;
      const first = results.current?.querySelector("button");
      if (!first) return;
      event.preventDefault();
      if (event.key === "ArrowDown") first.focus();
      else first.click();
    }} size="3" aria-label="Search rules, files, settings" placeholder="Search rules, files, settings…" value={state.query}
      onChange={(event) => { if (results.current) results.current.scrollTop = 0; actions.update({ query: event.target.value }); }}><TextField.Slot><Search size={16} /></TextField.Slot></TextField.Root>
    <div ref={results} className={styles.results} onKeyDown={(event) => {
      if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
      const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
      const index = buttons.indexOf(event.target as HTMLButtonElement);
      event.preventDefault();
      if (index === 0 && event.key === "ArrowUp") input.current?.focus();
      else buttons[index + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
    }}>
      {choices.length > 0 && <h3>Configuration · {repository.inspection.packageId ?? repository.inspection.applicationId ?? "Project"}</h3>}
      {choices.map(({ id, label, owner, kind }) => <button type="button" key={id} aria-label={label} onClick={() => actions.configure(id, owner)}>
        <Entity kind={kind === "decision" ? kind : id} />{label}<small>{kind}</small></button>)}
      {nodes.length > 0 && <h3>Locations</h3>}
      {nodes.map((node) => <button type="button" key={node.path} onClick={() => actions.inspect(node.path)}><StructureIcon node={node} /><code>{node.path}</code></button>)}
      {matches.length > 0 && <h3>Rules</h3>}
      {matches.map(({ code }) => <RuleReference key={code} code={code} />)}
      {!count && <p>No matches in this project or the library. Try a shorter search.</p>}
    </div>
    <footer className={styles.searchHelp}>
      <span role="status">{count} {count === 1 ? "result" : "results"} shown</span>
      <kbd>↑</kbd><kbd>↓</kbd> Move <kbd>Enter</kbd> Open <kbd>Esc</kbd> Close
    </footer>
  </>;
}

function Guide({ feature }: { feature: string }): ReactElement {
  const { project, actions, repository } = useExplorer();
  const { inspection } = repository;
  const settings = selectCurrent(project, feature, inspection);
  const example = settings.find(({ id }) => ["server-cache", "fastify", "contract"].includes(id));
  const workspaceSteps = inspection.profile?.id === "node-server" ? [
    ["module", "Start with a module", "A module owns one business area. Open it to choose how it stores data and where its connections live."],
    ["runtime", "Decide what starts the work", "HTTP handles requests, Schedule runs jobs at set times and Workers process messages from queues. The gear opens settings. The switch turns a capability on."],
    ["fastify", "Connect a module", "After enabling HTTP, select the modules that provide routes. Request logging needs HTTP, so turn logging off before removing HTTP."],
  ] : inspection.packageId ? [
    ["package", "Share a package", "A package gives other workspaces one public way to use shared code. Its import name stays separate from its folder path."],
    ["contract", "Choose a responsibility", "The package contract sets the public files and default runtimes. Distribution tells consumers whether to use source code or a compiled build."],
    ["dependencies", "Check both directions", "Public files define what others can import. Dependencies define what this package can import. A runtime stays required while a public file uses it."],
  ] : [
    ["application", "Choose an application", "Select a workspace to see its settings. Each client contains features, and a server organizes its work into modules."],
    ["extension", "Add a capability", "The gear previews an extension. Its switch applies the change immediately. Server cache also turns on Backend integration to fetch the original data."],
    ["decision", "Decide how it works", "With the cache enabled, choose when data becomes out of date. Compare previews alternatives. Policy effects shows the requirements behind the current choice."],
  ];
  const steps = [
    ...workspaceSteps,
    ["rule", "Follow a rule", "Rules describe what MonoAtlas can check. Select a folder and open Rules to see why each requirement matters."],
    ["target", "Find where it applies", "A rule application ties one requirement to a particular part of your project. Its settings and target paths explain what a future check will examine."],
  ];
  return <>
    <div className={styles.guide}>{steps.map(([kind, title, copy]) => <section key={kind}>
      <Entity kind={kind} size={36} /><div><h3>{title}</h3><p>{copy}</p></div></section>)}</div>
    {example && <Button type="button" onClick={() => actions.configure(example.id, example.owner)}>Explore {example.id === "fastify" ? "HTTP" : example.label.toLowerCase()}<ArrowRight size={15} /></Button>}
  </>;
}

export function Overlays({ feature }: { feature: string }): ReactElement {
  const { state, actions } = useExplorer();
  if (!state.overlay) return <></>;
  const search = state.overlay === "search";
  return <Dialog.Root open onOpenChange={(open) => { if (!open) actions.update({ overlay: null }); }}>
    <Dialog.Content className={styles.dialog} data-search={search} maxWidth="590px" onOpenAutoFocus={(event) => {
      if (!search || !(event.target instanceof HTMLElement)) return;
      event.preventDefault();
      event.target.querySelector("input")?.focus();
    }}>
      <header><Dialog.Title>{search ? "Find in MonoAtlas" : "How the pieces fit together"}</Dialog.Title>
        <Dialog.Close><IconButton type="button" variant="ghost" color="gray" aria-label="Close"><X size={18} /></IconButton></Dialog.Close></header>
      <Dialog.Description>{search ? "Jump to a location, open a setting or read a rule." : "Your edits stay in this browser. Preview the seed to see the files you can download."}</Dialog.Description>
      {search ? <SearchResults feature={feature} /> : <Guide feature={feature} />}
    </Dialog.Content>
  </Dialog.Root>;
}
