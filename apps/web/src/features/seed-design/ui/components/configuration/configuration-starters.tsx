import { getSeedExclusionReason, getSeedExampleAvailability, type SeedDesign } from "@monoatlas/analyzer/architecture";

import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { ChoiceInfo } from "@web/shared/ui/components/architecture/choice-explanation-dialog.js";

import layoutStyles from "@web/features/seed-design/ui/components/configuration/configuration-layout.module.css";
import type { ConfigurationProps } from "@web/features/seed-design/ui/components/configuration/configuration-panel.types.js";
import { explainSeedExample, explainSeedNode } from "@web/features/seed-design/ui/model/seed-choice-explanation.js";

import type { ReactElement } from "react";


export function ConfigurationStarters({ reference, selection, toggleExcluded, setStartersIncluded, setFeatureStorageIncluded }: Pick<ConfigurationProps, "reference" | "toggleExcluded" | "setStartersIncluded" | "setFeatureStorageIncluded"> & { selection: SeedDesign["selection"] }): ReactElement {
  const areas = reference.nodes.filter((node) => node.seedSelection === "area");
  const files = reference.nodes.filter((node) => node.seedSelection === "file" && node.contentKind === "starter" && node.nodeId !== "feature.storage-file");
  const storageFiles = reference.nodes.filter((node) => node.seedSelection === "file" && node.contentKind === "starter" && node.nodeId === "feature.storage-file");
  const excludedNodes = reference.nodes.filter((node) => selection.excluded.some((item) => item.nodeId === node.nodeId && item.owner === node.owner));
  return <section className={`${layoutStyles["configuration-section"]} ${layoutStyles["project-selection-section"]} ${layoutStyles["starter-files"]}`}>
      <h3 className={layoutStyles["configuration-section-label"]}>Starter files</h3>
      <div className={`${layoutStyles["starter-choice"]} ${layoutStyles["starter-master-choice"]}`}>
        <label htmlFor="include-neutral-starters"><strong>Include neutral starter files</strong><small>Add editable templates to this application.</small></label>
        <input id="include-neutral-starters" type="checkbox" aria-label="Include neutral starter files" checked={selection.starters} onChange={(event) => setStartersIncluded(event.target.checked)} />
      </div>
      {storageFiles.length > 0 && <>
        <h4 className={layoutStyles["configuration-section-label"]}>Feature storage</h4>
        <p className={layoutStyles["configuration-field-hint"]}>Choose storage starter files per feature. Each feature inherits the global starter setting until you change it here.</p>
        {storageFiles.map((node) => {
          const override = selection.storage?.find((item) => item.owner === node.owner);
          const excluded = excludedNodes.includes(node);
          const parentExcluded = excludedNodes.some((ancestor) => ancestor.kind === "directory" && node.path.startsWith(ancestor.path + "/"));
          return <div className={layoutStyles["starter-choice"]} key={`${node.owner}:${node.nodeId}`}>
            <label htmlFor={`storage-${node.owner}`}><code>{node.path}</code><small>Feature: {node.owner}</small></label>
            <input id={`storage-${node.owner}`} type="checkbox" aria-label={`Include storage starter for ${node.owner}`} disabled={parentExcluded} checked={!excluded && !parentExcluded && (override?.enabled ?? selection.starters !== false)} onChange={(event) => setFeatureStorageIncluded(node.owner, event.target.checked)} />
          </div>;
        })}
      </>}
      {areas.length > 0 && <>
      <h4 className={layoutStyles["configuration-section-label"]}>Application structure</h4>
      <p className={layoutStyles["configuration-field-hint"]}>Choose starting folders shared by this application’s features.</p>
      {areas.map((node) => {
      const blocked = getSeedExclusionReason(node, reference);
      return <div className={`${layoutStyles["starter-choice"]}`} key={node.nodeId}>
        <label htmlFor={`starter-area-${node.nodeId}`}><code>{node.path}</code><small>{node.description}</small></label>
        {blocked && <ChoiceInfo label={`${node.path} starter`} explain={() => explainSeedNode(reference, node, blocked)} />}
        <input id={`starter-area-${node.nodeId}`} type="checkbox" aria-label={`Include starter ${node.path}`} disabled={Boolean(blocked)} checked={!selection.excluded.some((item) => item.nodeId === node.nodeId && item.owner === node.owner)} onChange={(event) => toggleExcluded(node.nodeId, node.owner, !event.target.checked)} />
      </div>;
    })}
      </>}
      {files.length > 0 && <>
        <h4 className={layoutStyles["configuration-section-label"]}>Optional neutral files</h4>
        <p className={layoutStyles["configuration-field-hint"]}>{selection.starters ? "Choose which optional neutral starter files to include. This does not remove their architecture boundaries or rules." : "Starter files are off globally. Saved per-file choices return when you turn them back on."}</p>
        {files.map((node) => {
          const parentExcluded = excludedNodes.find((ancestor) => ancestor.kind === "directory" && node.path.startsWith(`${ancestor.path}/`));
          const blocked = getSeedExclusionReason(node, reference);
          const excluded = selection.excluded.some((item) => item.nodeId === node.nodeId && item.owner === node.owner);
          const included = selection.starters && !parentExcluded && !excluded;
          return <div className={`${layoutStyles["starter-choice"]}`} key={`${node.owner}:${node.nodeId}`}><label htmlFor={`starter-${node.owner}-${node.nodeId}`}><code>{node.path}</code><small>{node.owner === "repository" ? "Repository" : `Feature: ${node.owner}`}</small></label>{(blocked || parentExcluded) && <ChoiceInfo label={`${node.path} starter file`} explain={() => explainSeedNode(reference, node, blocked, parentExcluded)} />}<input id={`starter-${node.owner}-${node.nodeId}`} type="checkbox" aria-label={`Include starter file ${node.path}`} checked={included} disabled={!selection.starters || Boolean(parentExcluded) || Boolean(blocked)} onChange={(event) => toggleExcluded(node.nodeId, node.owner, !event.target.checked)} /></div>;
        })}
      </>}
  </section>;
}

export function ConfigurationSeed({ reference, featureName, selection, toggleExample }: Pick<ConfigurationProps, "reference" | "featureName" | "toggleExample"> & { selection: SeedDesign["selection"] }): ReactElement {
  return <>
    <section className={`${layoutStyles["configuration-section"]} ${layoutStyles["project-selection-section"]}`}><h3 className={layoutStyles["configuration-section-label"]}>Example content</h3>
      <p className={layoutStyles["configuration-field-hint"]}>Add a worked example to {featureName}. Examples are separate from your architecture choices.</p>
      {Object.entries(catalog.examples).map(([id, example]) => {
        const included = selection.examples.some((item) => item.id === id && item.owner === featureName);
        const availability = getSeedExampleAvailability(id, reference);
        return <div className={`${layoutStyles["starter-choice"]}`} key={id}><label htmlFor={`example-${id}`}>{example.label}<small>{example.description}</small></label>{!availability.available && <ChoiceInfo label={`${example.label} example`} explain={() => explainSeedExample(reference, featureName, id, availability.reasons)} />}<input id={`example-${id}`} type="checkbox" aria-label={`Include ${example.label} example for ${featureName}`} disabled={!availability.available && !included} checked={included} onChange={(event) => toggleExample(id, featureName, event.target.checked)} /></div>;
      })}
    </section>
  </>;
}
