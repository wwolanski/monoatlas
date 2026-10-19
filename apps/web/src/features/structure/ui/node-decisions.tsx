import { type ReactElement } from "react";

import { catalog } from "@web/features/structure/ui/structure-model.js";

import type { ArchitectureDecisionRecord, ArchitectureOptions, ArchitectureOrigin } from "@repoatlas/analyzer/architecture";

function sourceLabel(source?: string): string {
  return source === "feature" ? "Feature override" : source === "configuration" ? "Repository choice" : "Blueprint default";
}

function originLabel(origin: ArchitectureOrigin): string {
  if (origin.kind === "blueprint") return catalog.blueprints[origin.id]?.label ?? origin.id;
  if (origin.kind === "extension") return `${catalog.extensions[origin.id]?.label ?? origin.id} enabled`;
  const decision = catalog.decisions[origin.id];
  return `${decision?.label ?? origin.id}: ${decision?.options[origin.value]?.label ?? origin.value}`;
}

export function NodeDecisions({ decisions, origins, options }: { decisions: readonly ArchitectureDecisionRecord[]; origins: readonly ArchitectureOrigin[]; options: ArchitectureOptions }): ReactElement {
  return <div className="node-tab-content">
    <p className="inspector-intro">The choices that shape this part of the tree. Change them in Configuration on the left.</p>
    {decisions.length ? <div className="node-choice-list">{decisions.map((decision) => {
      const definition = catalog.decisions[decision.id];
      const option = definition?.options[decision.value];
      return <section className="node-choice" key={decision.id}>
        <h3>{definition?.label ?? decision.id}</h3><strong>{option?.label ?? decision.value}</strong>
        <p>{option?.description ?? definition?.description}</p><span className="choice-source">{sourceLabel(decision.source)}</span>
      </section>;
    })}</div> : <p className="inspector-empty">No configurable choices directly affect this location.</p>}
    <details className="inspector-disclosure">
      <summary>Available choices <span>{options.decisions.length + options.extensions.length}</span></summary>
      <p>These choices come from the shared architecture catalog for {options.owner} ({options.scope} scope). Availability reflects resolver and composition checks for this scope.</p>
      {options.decisions.map((decision) => <section className="node-choice" key={`decision-${decision.id}`}>
        <h3>{decision.label}</h3><span className="choice-source">Owner: {decision.current.owner} · Scope: {decision.scope} · Module: {decision.module}</span>
        <p>Current choice: {decision.current.value}</p>
        <p>Affects: {decision.affects.join(", ")}</p>
        <p>{decision.description}</p>
        <ul>{decision.options.map((option) => <li key={option.value}>
          <strong>{option.label ?? option.value}</strong> · {option.available ? "Available" : "Unavailable"}
          {option.description && <p>{option.description}</p>}
          {option.requires.length > 0 && <p>Requires: {option.requires.join(", ")}</p>}
          {option.affects && <p>Affects: {option.affects.join(", ")}</p>}
          {option.reasons.map((reason, index) => <p key={`${reason.code}-${index}`}>{reason.message}</p>)}
        </li>)}</ul>
      </section>)}
      {options.extensions.map((extension) => <section className="node-choice" key={`extension-${extension.id}`}>
        <h3>{extension.label}</h3><span className="choice-source">Owner: {extension.current.owner} · Scope: {extension.current.scope} · Module: {extension.module}</span>
        <p>Current state: {extension.current.enabled ? "Enabled" : "Disabled"}</p>
        <p>{extension.description}</p>
        <ul>{extension.options.map((option) => <li key={String(option.value)}>
          <strong>{option.value ? "Enabled" : "Disabled"}</strong> · {option.available ? "Available" : "Unavailable"}
          {option.requires.length > 0 && <p>Requires: {option.requires.join(", ")}</p>}
          {option.reasons.map((reason, index) => <p key={`${reason.code}-${index}`}>{reason.message}</p>)}
        </li>)}</ul>
      </section>)}
      {options.decisions.length + options.extensions.length === 0 && <p className="inspector-empty">No architecture choices are declared for this location.</p>}
    </details>
    {origins.length > 0 && <details className="inspector-disclosure node-origins"><summary>Why this location exists</summary><p>These parts of the architecture added this location to the reference.</p><ul>{origins.map((origin, index) => <li key={`${origin.kind}-${origin.id}-${index}`}><strong>{originLabel(origin)}</strong><span>{origin.kind === "blueprint" ? "Base structure" : sourceLabel(origin.source)}</span></li>)}</ul></details>}
  </div>;
}
