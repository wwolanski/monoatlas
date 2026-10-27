import { Cross2Icon, QuestionMarkCircledIcon } from "@radix-ui/react-icons";
import { Button, Dialog, IconButton } from "@radix-ui/themes";
import { type ReactElement } from "react";

import { ROLES, STATE_GUIDE } from "@web/shared/ui/architecture/model/catalog-presentation.js";

import { cx } from "@web/features/architecture-explorer/ui/components/styles.js";


export function TreeGuide(): ReactElement {
  return <Dialog.Root>
    <Dialog.Trigger><Button variant="ghost" color="gray" size="1"><QuestionMarkCircledIcon />Tree guide</Button></Dialog.Trigger>
    <Dialog.Content maxWidth="600px" className={cx("tree-guide-dialog")}>
      <div className={cx("dialog-heading")}><Dialog.Title>How to read this tree</Dialog.Title><Dialog.Close><IconButton variant="ghost" color="gray" aria-label="Close tree guide"><Cross2Icon /></IconButton></Dialog.Close></div>
      <Dialog.Description size="2">This is a design reference, not a scan of your repository. Select a location to understand its responsibility.</Dialog.Description>
      <section><h3>Two structure views</h3><p><strong>Seed output</strong> lists the exact files and folders included by the current seed choices. <strong>Architecture contract</strong> describes the boundaries, roles, and rules for the selected feature, including boundaries that currently contain no files. Directory requirements depend on the active architecture choices; empty optional organization directories do not need to exist in a repository.</p><p>Base files are required by the active contract. Starter files are optional neutral templates. Example files are optional worked examples, shown only when selected.</p></section>
      <section><h3>Reading the markers</h3><div className={cx("legend-line")}><span className={cx("coverage-marker enforced")} /><div><strong>Checked boundary</strong><p>Rules can inspect its folder structure and imports.</p></div></div><div className={cx("legend-line")}><span className={cx("coverage-marker guidance")} /><div><strong>Architectural guidance</strong><p>The intended behavior also needs review. Applicable structure and import checks still apply.</p></div></div><p>A passing check does not prove that business behavior is correct. Example files illustrate a design; they are not required starter code.</p></section>
      <section><h3>Where should state live?</h3><p>React local state is always available for a component or form. Enable Shared UI state only when a value needs to be shared across UI parts. Generic UI hooks and state-binding hooks have separate choices, with state bindings under ui/hooks.</p>{STATE_GUIDE.map(({ name, location, layer }) => <div className={cx("state-guide-row")} key={name}><span className={cx(`layer-dot role-${ROLES[layer]?.color ?? "gray"}`)} /><span>{name}</span><code>{location}</code></div>)}</section>
      <section><h3>Using the inspector</h3><p><strong>Overview</strong> explains what belongs in a location. <strong>Checks</strong> lists automated rules and human review guidance. <strong>Decisions</strong> explains the choices behind the layout.</p></section>
    </Dialog.Content>
  </Dialog.Root>;
}
