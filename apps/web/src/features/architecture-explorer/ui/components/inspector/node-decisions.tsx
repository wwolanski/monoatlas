import { explainArchitectureChoice, isArchitectureDecisionVisible } from "@monoatlas/analyzer/architecture";


import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { ChoiceInfo } from "@web/shared/ui/components/architecture/choice-explanation-dialog.js";
import { Entity } from "@web/shared/ui/components/entity.js";
import { keyedEntries } from "@web/shared/ui/keyed-entries.js";

import { cx } from "@web/features/architecture-explorer/ui/components/styles.js";

import type { ArchitectureDecisionRecord, ArchitectureOptions, ArchitectureOrigin, ArchitecturePresetRecord, DecisionReferenceArchitecture } from "@monoatlas/analyzer/architecture";
import type { ReactElement } from "react";

const emptyPresets: readonly ArchitecturePresetRecord[] = [];

function sourceLabel(source?: string): string {
  return source === "preset" ? "Feature profile" : source === "feature" ? "Feature override" : source === "configuration" ? "Repository choice" : "Blueprint default";
}

function originLabel(origin: ArchitectureOrigin): string {
  if (origin.kind === "example") return catalog.examples[origin.id]?.label ?? origin.id;
  if (origin.kind === "blueprint") return catalog.blueprints[origin.id]?.label ?? origin.id;
  if (origin.kind === "extension") return `${catalog.extensions[origin.id]?.label ?? origin.id} enabled`;
  const decision = catalog.decisions[origin.id];
  return `${decision?.label ?? origin.id}: ${decision?.options[origin.value]?.label ?? origin.value}`;
}

export function NodeDecisions({ configure, decisions, origins, options, reference, presets = emptyPresets }: { configure?: (id: string, owner: string) => void; decisions: readonly ArchitectureDecisionRecord[]; origins: readonly ArchitectureOrigin[]; options: ArchitectureOptions; reference: DecisionReferenceArchitecture; presets?: readonly ArchitecturePresetRecord[] }): ReactElement {
  const featureName = options.scope === "feature" ? options.owner : undefined;
  const relevantDecisions = decisions.filter((decision) => isArchitectureDecisionVisible(reference, decision.id));
  const availableDecisions = options.decisions.filter((decision) => isArchitectureDecisionVisible(reference, decision.id));
  return <div className={cx("node-tab-content")}>
    <h3 className={cx("inspector-subheading")}>What shapes this location?</h3>
    {origins.filter((origin) => origin.kind === "extension").map((origin) =>
      <button type="button" key={origin.id} className={cx("configureLink")} onClick={() => configure?.(origin.id, options.owner)}>
        <Entity kind={origin.id} />{catalog.extensions[origin.id]?.label} enables this location →</button>)}
    {relevantDecisions.length ? <div className={cx("node-choice-list")}>{relevantDecisions.map((decision) => {
      const definition = catalog.decisions[decision.id];
      const option = definition?.options[decision.value];
      return <section className={cx("node-choice")} data-testid="node-choice" key={decision.id}>
        <h3><Entity kind="decision" size={22} /> {definition?.label ?? decision.id}</h3><strong>{option?.label ?? decision.value}</strong>
          <p>{option?.description ?? definition?.description}</p><span className={cx("choice-source")}>{sourceLabel(decision.source)}</span>
          {configure && <button type="button" className={cx("configureLink")} onClick={() => configure(decision.id, decision.owner)}>Compare options →</button>}
          {decision.preset && <p>Profile default: {decision.preset.value}{decision.deviation ? ` · locally changed to ${decision.value}` : " · effective value"}</p>}
      </section>;
    })}</div> : <p className={cx("inspector-empty")}>No configurable choices directly affect this location.</p>}
    <details className={cx("inspector-disclosure")}>
      <summary>Available choices <span>{availableDecisions.length + options.extensions.length + options.presets.length}</span></summary>
      <p>These choices come from the shared architecture catalog for {options.owner} ({options.scope} scope). Availability reflects resolver and composition checks for this scope.</p>
      {presets.map((preset) => <section className={cx("node-choice")} data-testid="node-choice" key={`profile-${preset.module}`}>
        <h3>{catalog.modules[preset.module]?.label ?? preset.module} feature profile</h3>
        <strong>{preset.preset} · v{preset.version}</strong>
        <p>Profile choices are local to {preset.owner}. Effective decisions below show which defaults apply.</p>
        <span className={cx("choice-source")}>{preset.status === "exact" ? "Profile defaults unchanged" : "Profile has local deviations"}</span>
        {preset.deviations.length > 0 && <ul>{preset.deviations.map((deviation) => <li key={deviation.id}><strong>{catalog.decisions[deviation.id]?.label ?? deviation.id}</strong><p>Profile: {deviation.presetValue} · Effective: {deviation.value} · {sourceLabel(deviation.source)}</p></li>)}</ul>}
      </section>)}
      {availableDecisions.map((decision) => <section className={cx("node-choice")} data-testid="node-choice" key={`decision-${decision.id}`}>
        <h3>{decision.label}</h3><span className={cx("choice-source")}>Owner: {decision.current.owner} · Scope: {decision.scope} · Module: {decision.module}</span>
        <p>Current choice: {decision.current.value}</p>
        <p>Affects: {decision.affects.join(", ")}</p>
        <p>{decision.description}</p>
        <ul>{decision.options.map((option) => <li key={option.value}>
          <strong>{option.label ?? option.value}</strong> · {option.available ? "Available" : "Unavailable"}
          {option.description && <p>{option.description}</p>}
          {option.affects && <p>Affects: {option.affects.map((id) => catalog.modules[id]?.label ?? id).join(", ")}</p>}
          {!option.available && <ChoiceInfo label={`${option.label ?? option.value} · ${decision.label}`} explain={() => explainArchitectureChoice(reference, featureName, { kind: "decision", id: decision.id, value: option.value }, option)} />}
        </li>)}</ul>
      </section>)}
      {options.extensions.map((extension) => <section className={cx("node-choice")} data-testid="node-choice" key={`extension-${extension.id}`}>
        <h3>{extension.label}</h3><span className={cx("choice-source")}>Owner: {extension.current.owner} · Scope: {extension.current.scope} · Module: {extension.module}</span>
        <p>Current state: {extension.current.enabled ? "Enabled" : "Disabled"}</p>
        <p>{extension.description}</p>
        <ul>{extension.options.map((option) => <li key={String(option.value)}>
          <strong>{option.value ? "Enabled" : "Disabled"}</strong> · {option.available ? "Available" : "Unavailable"}
          {!option.available && <ChoiceInfo label={`${option.value ? "On" : "Off"} · ${extension.label}`} explain={() => explainArchitectureChoice(reference, featureName, { kind: "extension", id: extension.id, value: option.value }, option)} />}
        </li>)}</ul>
      </section>)}
      {options.presets.map((profile) => <section className={cx("node-choice")} data-testid="node-choice" key={`available-profile-${profile.module}`}>
        <h3>{catalog.modules[profile.module]?.label ?? profile.module} profile options</h3>
        <span className={cx("choice-source")}>Owner: {profile.current?.owner ?? options.owner} · Scope: {profile.scope} · Module: {profile.module}</span>
        {profile.options.map((option) => <div key={`${option.value}@${option.version}`}>
          <strong>{option.label ?? option.value} · v{option.version}</strong>
          <span className={cx("choice-source")}>{option.available ? "Available" : "Unavailable"}</span>
          {option.description && <p>{option.description}</p>}
          <p>Affects: {(option.affects ?? [profile.module]).map((id) => catalog.modules[id]?.label ?? id).join(", ")}</p>
          <ul>{Object.entries(option.decisions).map(([id, value]) => <li key={id}><strong>{catalog.decisions[id]?.label ?? id}</strong>: {catalog.decisions[id]?.options[value]?.label ?? value}</li>)}</ul>
          {!option.available && <ChoiceInfo label={`${option.label ?? option.value} · ${profile.label}`} explain={() => explainArchitectureChoice(reference, featureName, { kind: "preset", id: profile.module, value: option.value }, option)} />}
        </div>)}
      </section>)}
      {availableDecisions.length + options.extensions.length + options.presets.length === 0 && <p className={cx("inspector-empty")}>No architecture choices are declared for this location.</p>}
    </details>
    {origins.length > 0 && <details className={cx("inspector-disclosure node-origins")}><summary>Why this location exists</summary><p>These parts of the architecture added this location to the reference.</p><ul>{keyedEntries(origins, (origin) => `${origin.kind}-${origin.id}-${origin.kind === "decision" ? origin.value : ""}`).map(({ item: origin, key }) => <li key={key}><strong>{originLabel(origin)}</strong><span>{origin.kind === "blueprint" ? "Base structure" : sourceLabel(origin.source)}</span></li>)}</ul></details>}
  </div>;
}
