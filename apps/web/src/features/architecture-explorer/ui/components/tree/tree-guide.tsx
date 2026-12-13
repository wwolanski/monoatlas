import { Cross2Icon, QuestionMarkCircledIcon } from "@radix-ui/react-icons";
import { Dialog, IconButton, Tooltip } from "@radix-ui/themes";
import { useState, type ReactElement } from "react";

import { ROLES, STATE_GUIDE } from "@web/shared/ui/architecture/model/catalog-presentation.js";

import { cx } from "@web/features/architecture-explorer/ui/components/styles.js";


export function TreeGuide(): ReactElement {
  const [open, setOpen] = useState(false);
  const [showHint, setShowHint] = useState(false);
  return <Dialog.Root open={open} onOpenChange={(next) => { setOpen(next); setShowHint(false); }}>
    <Tooltip content="Tree guide" open={!open && showHint} onOpenChange={setShowHint}><Dialog.Trigger><IconButton variant="ghost" color="gray" size="1" aria-label="Tree guide"><QuestionMarkCircledIcon /></IconButton></Dialog.Trigger></Tooltip>
    <Dialog.Content maxWidth="600px" className={cx("tree-guide-dialog")}>
      <div className={cx("dialog-heading")}><Dialog.Title>How to read this tree</Dialog.Title><Dialog.Close><IconButton variant="ghost" color="gray" aria-label="Close tree guide"><Cross2Icon /></IconButton></Dialog.Close></div>
      <Dialog.Description size="2">Select a folder to learn what belongs there. Changes in Configuration update the tree. Your project stays in this browser until you export it.</Dialog.Description>
      <section>
        <h3>Build a project</h3>
        <details><summary>Add a feature or workspace</summary>
          <p>Choose <strong>Add workspace</strong> to add a client, a server or a package. Under Workspace, select a React client. Under Project, enter a feature name such as <code>payments</code> and choose <strong>Add feature</strong>.</p>
          <p>A workspace has its own folder and dependencies. A feature groups one user need inside a client. A server groups its work into modules.</p>
        </details>
        <details><summary>Try the POS/WMS example</summary>
          <p>Choose <strong>New project</strong>, enter a name and select <strong>POS/WMS full-system example</strong>. Switch workspaces to compare <strong>contracts</strong> (flat), <strong>core</strong> (layered) and <strong>warehouse</strong> (feature-layered). In warehouse, follow the stock adapter through its port and the public entry of movements.</p>
        </details>
        <details><summary>See what a setting changes</summary>
          <p>Select the gear beside an extension. Open <strong>Policy effects</strong> under a choice to find affected locations and linked checks. The history icon opens the session’s <strong>Contract changes</strong>.</p>
          <p>Use <strong>New project</strong> to keep experiments separate from this design.</p>
        </details>
        <details><summary>Generate a seed</summary>
          <p>The seed is the set of files and folders generated from your design. In <strong>Seed output</strong>, select <strong>Preview seed</strong>. Use <strong>Seed settings</strong> to choose examples and starter files, then download the ZIP.</p>
          <p>To write files using the local CLI, choose <strong>Open in Operations</strong>. Run a preview first and verify the destination before confirming the write.</p>
        </details>
      </section>
      <section><h3>Understand the tree</h3>
        <details><summary>Two structure views</summary>
          <p><strong>Seed output</strong> lists the files and folders included by the current choices. <strong>Architecture contract</strong> also shows optional locations, their roles and rules.</p>
          <p>Base files belong to the active contract. Starter files are optional templates. Example files illustrate a working design.</p>
        </details>
        <details><summary>Reading the markers</summary><div className={cx("legend-line")}><span className={cx("coverage-marker enforced")} /><div><strong>Checked boundary</strong><p>Rules can inspect its folder structure and imports.</p></div></div><div className={cx("legend-line")}><span className={cx("coverage-marker guidance")} /><div><strong>Architectural guidance</strong><p>The intended behavior also needs review. Applicable structure and import checks still apply.</p></div></div><p>A passing check does not prove that business behavior is correct. Example files illustrate a design.</p></details>
        <details><summary>Where should state live?</summary><p>React local state is always available for a component or form. Enable Shared UI state only when a value needs to be shared across UI parts. Generic UI hooks and state-binding hooks have separate choices, with state bindings under ui/hooks.</p>{STATE_GUIDE.map(({ name, location, layer }) => <div className={cx("state-guide-row")} key={name}><span className={cx(`layer-dot role-${ROLES[layer]?.color ?? "gray"}`)} /><span>{name}</span><code>{location}</code></div>)}</details>
        <details><summary>Repository configuration</summary><p>The seed writes the resolved configuration to .monoatlas/config.yaml. An existing repository can split that file into YAML fragments using !include. The design contains their resolved values.</p></details>
        <details><summary>Keyboard navigation</summary><p>Focus a path and use ↑ or ↓ to move between rows. Use → to open a folder and ← to close it or move to its parent. Home and End reach the first and last visible rows. Press Enter to inspect.</p></details>
        <details><summary>Using the inspector</summary><p><strong>Overview</strong> explains what belongs in a location. <strong>Rules</strong> lists automated rules and human review guidance. <strong>Relationships</strong> explains the choices behind the layout.</p></details>
      </section>
    </Dialog.Content>
  </Dialog.Root>;
}
