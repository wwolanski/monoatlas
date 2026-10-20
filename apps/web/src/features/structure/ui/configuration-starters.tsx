import { getSeedExclusionReason, getSeedExampleAvailability } from "@repoatlas/analyzer/architecture";

import type { ConfigurationProps } from "@web/features/structure/ui/configuration-panel.types.js";
import { catalog } from "@web/features/structure/ui/structure-model.js";

import type { ReactElement } from "react";


export function ConfigurationStarters({ reference, nodeIds, selection, toggleExcluded }: ConfigurationProps & { nodeIds: readonly string[] }): ReactElement {
  const nodes = reference.nodes.filter((node) => node.seedSelection === "area" && nodeIds.includes(node.nodeId));
  return <section className="config-section project-selection-section">
    <h3 className="section-label">Repository starters</h3>
    <p className="field-hint">Choose starting areas for the repository. These choices apply to all features.</p>
    {nodes.map((node) => {
      const blocked = getSeedExclusionReason(node, reference);
      return <label className="starter-choice" key={node.nodeId}>
        <span><code>{node.path}</code><small>{blocked ?? node.description}</small></span>
        <input type="checkbox" aria-label={`Include starter ${node.path}`} disabled={Boolean(blocked)} checked={!selection.excluded.some((item) => item.nodeId === node.nodeId && item.owner === node.owner)} onChange={(event) => toggleExcluded(node.nodeId, node.owner, !event.target.checked)} />
      </label>;
    })}
  </section>;
}

export function ConfigurationSeed({ reference, featureName, selection, runtime, toggleExcluded, toggleExample }: ConfigurationProps): ReactElement {
  const excludedNodes = reference.nodes.filter((node) => selection.excluded.some((item) => item.nodeId === node.nodeId && item.owner === node.owner));
  const files = reference.nodes.filter((node) => node.seedSelection === "file");
  return <>
    <section className="config-section project-selection-section"><h3 className="section-label">Example content</h3>
      <p className="field-hint">Add a worked example to {featureName}. Examples are separate from your architecture choices.</p>
      {Object.entries(catalog.examples).map(([id, example]) => {
        const included = selection.examples.some((item) => item.id === id && item.owner === featureName);
        const availability = getSeedExampleAvailability(id, reference, runtime);
        return <label className="starter-choice" key={id}><span>{example.label}<small>{availability.available ? example.description : availability.reasons.join(" ")}</small></span><input type="checkbox" aria-label={`Include ${example.label} example for ${featureName}`} disabled={!availability.available && !included} checked={included} onChange={(event) => toggleExample(id, featureName, event.target.checked)} /></label>;
      })}
    </section>
    <details className="config-section starter-files"><summary>Starter files</summary>
      <p className="field-hint">Advanced: choose which empty files to generate at the start. Omitting a file keeps its module and architecture active.</p>
      {files.map((node) => {
        const parentExcluded = excludedNodes.some((ancestor) => ancestor.kind === "directory" && node.path.startsWith(`${ancestor.path}/`));
        const blocked = getSeedExclusionReason(node, reference);
        const included = !parentExcluded && !selection.excluded.some((item) => item.nodeId === node.nodeId && item.owner === node.owner);
        return <label className="starter-choice" key={`${node.owner}:${node.nodeId}`}><span><code>{node.path}</code><small>{blocked ?? (parentExcluded ? "Enable its repository starter area to include this file." : node.owner === "repository" ? "Repository" : `Feature: ${node.owner}`)}</small></span><input type="checkbox" aria-label={`Include starter file ${node.path}`} checked={included} disabled={parentExcluded || Boolean(blocked)} onChange={(event) => toggleExcluded(node.nodeId, node.owner, !event.target.checked)} /></label>;
      })}
    </details>
  </>;
}
