import { type ReactElement } from "react";

import { catalog } from "@web/features/structure/ui/structure-model.js";

import type { ArchitectureDecisionRecord, ArchitectureOrigin } from "@repoatlas/analyzer/architecture";

function sourceLabel(source?: string): string {
  return source === "feature" ? "Feature override" : source === "configuration" ? "Repository choice" : "Blueprint default";
}

function originLabel(origin: ArchitectureOrigin): string {
  if (origin.kind === "blueprint") return catalog.blueprints[origin.id]?.label ?? origin.id;
  if (origin.kind === "extension") return `${catalog.extensions[origin.id]?.label ?? origin.id} enabled`;
  const decision = catalog.decisions[origin.id];
  return `${decision?.label ?? origin.id}: ${decision?.options[origin.value]?.label ?? origin.value}`;
}

export function NodeDecisions({ decisions, origins }: { decisions: readonly ArchitectureDecisionRecord[]; origins: readonly ArchitectureOrigin[] }): ReactElement {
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
    {origins.length > 0 && <details className="inspector-disclosure node-origins"><summary>Why this location exists</summary><p>These parts of the architecture added this location to the reference.</p><ul>{origins.map((origin, index) => <li key={`${origin.kind}-${origin.id}-${index}`}><strong>{originLabel(origin)}</strong><span>{origin.kind === "blueprint" ? "Base structure" : sourceLabel(origin.source)}</span></li>)}</ul></details>}
  </div>;
}
