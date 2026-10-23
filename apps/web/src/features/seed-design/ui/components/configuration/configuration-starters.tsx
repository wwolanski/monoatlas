import { getSeedExclusionReason, getSeedExampleAvailability } from "@repoatlas/analyzer/architecture";

import { ChoiceInfo } from "@web/shared/ui/architecture/choice-explanation-dialog.js";
import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";

import type { ConfigurationProps } from "@web/features/seed-design/ui/components/configuration/configuration-panel.types.js";
import { explainSeedExample, explainSeedNode } from "@web/features/seed-design/ui/model/seed-choice-explanation.js";

import type { ReactElement } from "react";


export function ConfigurationStarters({ reference, nodeIds, selection, toggleExcluded, setStartersIncluded, showGlobalToggle = false }: ConfigurationProps & { nodeIds: readonly string[]; showGlobalToggle?: boolean }): ReactElement {
  const nodes = reference.nodes.filter((node) => node.seedSelection === "area" && nodeIds.includes(node.nodeId));
  return <section className="config-section project-selection-section">
    {showGlobalToggle && <>
      <h3 className="section-label">Neutral starter files</h3>
      <div className="starter-choice starter-master-choice">
        <label htmlFor="include-neutral-starters"><strong>Include neutral starter files</strong><small>Optional working templates are included in the seed. Required architecture files and selected examples are controlled separately.</small></label>
        <input id="include-neutral-starters" type="checkbox" aria-label="Include neutral starter files" checked={selection.starters} onChange={(event) => setStartersIncluded(event.target.checked)} />
      </div>
    </>}
    {nodes.length > 0 && <>
      <h3 className={`section-label${showGlobalToggle ? " starter-areas-heading" : ""}`}>{showGlobalToggle ? "Repository starter areas" : "Repository starters"}</h3>
      <p className="field-hint">Choose structural starting areas for the repository. These choices apply to all features.</p>
    </>}
    {nodes.map((node) => {
      const blocked = getSeedExclusionReason(node, reference);
      return <div className="starter-choice" key={node.nodeId}>
        <label htmlFor={`starter-area-${node.nodeId}`}><code>{node.path}</code><small>{node.description}</small></label>
        {blocked && <ChoiceInfo label={`${node.path} starter`} explain={() => explainSeedNode(reference, node, blocked)} />}
        <input id={`starter-area-${node.nodeId}`} type="checkbox" aria-label={`Include starter ${node.path}`} disabled={Boolean(blocked)} checked={!selection.excluded.some((item) => item.nodeId === node.nodeId && item.owner === node.owner)} onChange={(event) => toggleExcluded(node.nodeId, node.owner, !event.target.checked)} />
      </div>;
    })}
  </section>;
}

export function ConfigurationSeed({ reference, featureName, selection, toggleExcluded, toggleExample }: ConfigurationProps): ReactElement {
  const excludedNodes = reference.nodes.filter((node) => selection.excluded.some((item) => item.nodeId === node.nodeId && item.owner === node.owner));
  const files = reference.nodes.filter((node) => node.seedSelection === "file" && node.contentKind === "starter");
  return <>
    <section className="config-section project-selection-section"><h3 className="section-label">Example content</h3>
      <p className="field-hint">Add a worked example to {featureName}. Examples are separate from your architecture choices.</p>
      {Object.entries(catalog.examples).map(([id, example]) => {
        const included = selection.examples.some((item) => item.id === id && item.owner === featureName);
        const availability = getSeedExampleAvailability(id, reference);
        return <div className="starter-choice" key={id}><label htmlFor={`example-${id}`}>{example.label}<small>{example.description}</small></label>{!availability.available && <ChoiceInfo label={`${example.label} example`} explain={() => explainSeedExample(reference, featureName, id, availability.reasons)} />}<input id={`example-${id}`} type="checkbox" aria-label={`Include ${example.label} example for ${featureName}`} disabled={!availability.available && !included} checked={included} onChange={(event) => toggleExample(id, featureName, event.target.checked)} /></div>;
      })}
    </section>
    <details className="config-section starter-files"><summary>Starter files</summary>
      <p className="field-hint">{selection.starters ? "Choose which optional neutral starter files to include. This does not remove their architecture boundaries or rules." : "Starter files are off globally. Saved per-file choices return when you turn them back on."}</p>
      {files.map((node) => {
        const parentExcluded = excludedNodes.find((ancestor) => ancestor.kind === "directory" && node.path.startsWith(`${ancestor.path}/`));
        const blocked = getSeedExclusionReason(node, reference);
        const excluded = selection.excluded.some((item) => item.nodeId === node.nodeId && item.owner === node.owner);
        const included = selection.starters && !parentExcluded && !excluded;
        return <div className="starter-choice" key={`${node.owner}:${node.nodeId}`}><label htmlFor={`starter-${node.owner}-${node.nodeId}`}><code>{node.path}</code><small>{node.owner === "repository" ? "Repository" : `Feature: ${node.owner}`}</small></label>{(blocked || parentExcluded) && <ChoiceInfo label={`${node.path} starter file`} explain={() => explainSeedNode(reference, node, blocked, parentExcluded)} />}<input id={`starter-${node.owner}-${node.nodeId}`} type="checkbox" aria-label={`Include starter file ${node.path}`} checked={included} disabled={!selection.starters || Boolean(parentExcluded) || Boolean(blocked)} onChange={(event) => toggleExcluded(node.nodeId, node.owner, !event.target.checked)} /></div>;
      })}
    </details>
  </>;
}
