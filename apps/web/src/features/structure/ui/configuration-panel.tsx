import { InfoCircledIcon, LayersIcon, ResetIcon } from "@radix-ui/react-icons";
import { IconButton, TextField, Tooltip } from "@radix-ui/themes";
import { getArchitectureOptions } from "@repoatlas/analyzer/architecture";
import { useState, type ReactElement } from "react";

import { PanelHeading, StatusBadge } from "@web/shared/ui/fields.js";

import { architectureRequirementIds, architectureRequirementsEnabled } from "@web/features/structure/domain/architecture-requirements.js";
import { baseline, catalog, decisions, extensions } from "@web/features/structure/ui/structure-model.js";
import { DecisionSelect, SemanticMark } from "@web/features/structure/ui/structure-visuals.js";

import type { ArchitectureDecisionRecord, ArchitectureSelections, DecisionReferenceArchitecture } from "@repoatlas/analyzer/architecture";

interface ConfigurationProps { featureNames: string[]; featureName: string; setFeatureName: (name: string) => void; selectFeatureName: (name: string) => void; addFeature: (name: string) => void; removeFeature: (name: string) => void; options: ArchitectureSelections; reference: DecisionReferenceArchitecture; references: readonly DecisionReferenceArchitecture[]; rootPaths: { packages: string | null; tests: string | null }; selection: { excluded: Array<{ nodeId: string; owner: string }>; examples: Array<{ id: string; owner: string }> }; toggleExcluded: (nodeId: string, owner: string, excluded: boolean) => void; toggleExample: (id: string, owner: string, included: boolean) => void; setRootEnabled: (root: "packages" | "tests", enabled: boolean) => void; updateDecision: (id: string, value: string) => void; updateExtension: (id: string, enabled: boolean) => void; updatePreset: (module: string, preset: string | null, version?: number) => void; decisionRecord?: ArchitectureDecisionRecord[]; valid: boolean; reset: () => void; }

export function Configuration({ featureNames, featureName, setFeatureName, selectFeatureName, addFeature, removeFeature, options, reference, references, rootPaths, selection, toggleExcluded, toggleExample, setRootEnabled, updateDecision, updateExtension, updatePreset, decisionRecord = [], valid, reset }: ConfigurationProps): ReactElement {
  const [newFeatureName, setNewFeatureName] = useState("");
  const featureNameFormatIsValid = /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(featureName.trim());
  const featureNameIsReserved = ["__proto__", "constructor", "prototype", "repository"].includes(featureName.trim());
  const featureNameIsDuplicate = featureNames.filter((name) => name.trim() === featureName.trim()).length > 1;
  const featureNameError = featureNameIsReserved ? "This name is reserved. Choose a different feature name." : featureNameIsDuplicate ? "Each feature needs a unique name." : "Start with a letter. Use letters, numbers, hyphens or underscores.";
  const activeExtensionIds = new Set(extensions.filter(([id]) => options.extensions[id]).map(([id]) => id));
  const moduleCards = Object.entries(catalog.modules).map(([id, module]) => ({
    id,
    module,
    extension: extensions.find(([, definition]) => definition.module === id),
    decisions: decisions.filter(([, definition]) => definition.module === id),
  })).filter(({ extension, decisions: ownedDecisions }) => extension || ownedDecisions.length > 0);
  const orderedModuleCards = [
    ...moduleCards.filter(({ extension }) => extension),
    ...moduleCards.filter(({ extension }) => !extension),
  ];
  const featureNode = reference.nodes.find((node) => node.role === "feature");
  const normalizedFeatureName = featureNode?.path.split("/").at(-1) ?? featureName.trim();
  const featureOptions = getArchitectureOptions(reference, featureNode ?? null, { featureName: normalizedFeatureName });
  const optionalChoices = new Map<string, { nodeId: string; owner: string; path: string }>();
  for (const ownerReference of references) {
    const featureOwner = ownerReference.nodes.find((node) => node.role === "feature")?.path.split("/").at(-1) ?? "repository";
    for (const node of ownerReference.nodes) {
      if (node.kind !== "directory" || node.presence !== "optional" || ["source", "features", "feature", "packages", "tests"].includes(node.role) || node.contentKind === "example") continue;
      const owner = node.owner ?? (node.path.startsWith("src/features/") ? featureOwner : "repository");
      optionalChoices.set(`${owner}:${node.nodeId}`, { nodeId: node.nodeId, owner, path: node.path });
    }
  }
  return <div className="sidebar-inner">
    <PanelHeading eyebrow="WORKSPACE" title="Configuration"><Tooltip content="Reset configuration"><IconButton size="1" variant="ghost" color="gray" aria-label="Reset configuration" onClick={reset}><ResetIcon /></IconButton></Tooltip></PanelHeading>
    <div className="profile-card"><span className="profile-icon"><LayersIcon /></span><div><strong>Feature layered</strong><span>Decision-based architecture</span></div><StatusBadge>v{catalog.version}</StatusBadge></div>
    <section className="config-section"><h3 className="section-label">MODULE</h3>
      <div className="feature-instance-list" role="group" aria-label="Feature instances">{featureNames.map((name) => <div className="feature-instance" key={name}><button type="button" className="feature-instance-select" aria-current={name === featureName ? "true" : undefined} onClick={() => selectFeatureName(name)}>{name}</button>{featureNames.length > 1 && <button type="button" className="feature-instance-remove" aria-label={`Remove feature ${name}`} onClick={() => removeFeature(name)}>Remove</button>}</div>)}</div>
      <form className="add-feature-form" onSubmit={(event) => { event.preventDefault(); addFeature(newFeatureName); setNewFeatureName(""); }}><TextField.Root aria-label="New feature name" placeholder="billing" value={newFeatureName} onChange={(event) => setNewFeatureName(event.target.value)} /><button type="submit" disabled={!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(newFeatureName.trim()) || featureNames.includes(newFeatureName.trim())}>Add feature</button></form>
      <label className="field"><span className="field-label">Feature name</span><TextField.Root aria-label="Feature name" value={featureName} onChange={(event) => setFeatureName(event.target.value)} aria-invalid={!valid} aria-describedby={!valid ? "feature-error" : undefined} placeholder="orders" /></label>
      {!valid ? <p className="field-error" id="feature-error" role="alert">{featureNameFormatIsValid && !featureNameIsReserved && !featureNameIsDuplicate ? "Another feature name needs attention before export." : featureNameError}</p> : <p className="field-hint">One business capability, one owner.</p>}
    </section>
    {featureOptions.presets.length > 0 && <section className="config-section profile-config-section"><h3 className="section-label">FEATURE PROFILES</h3>
      {featureOptions.presets.map((profile) => <label className="field" key={profile.module}>
        <span className="field-label">{catalog.modules[profile.module]?.label ?? profile.module} profile</span>
        <select aria-label={`${catalog.modules[profile.module]?.label ?? profile.module} profile`} className="profile-select" value={profile.current?.preset ?? ""} onChange={(event) => {
          const selected = profile.options.find((option) => option.value === event.target.value);
          updatePreset(profile.module, selected?.value ?? null, selected?.version ?? 1);
        }}>
          <option value="">No profile</option>
          {profile.options.map((option) => <option key={`${option.value}@${option.version}`} value={option.value} disabled={!option.available}>{option.label} · v{option.version}</option>)}
        </select>
        <p className="field-hint">Selects local defaults for this feature. It does not enable required capabilities automatically. Removing the profile also clears its local overrides.</p>
        {profile.options.filter((option) => !option.available).map((option) => <p className="module-requirement" key={`unavailable-${option.value}`}>{option.label}: {option.reasons.map((reason) => reason.message).join(" ")}</p>)}
      </label>)}
    </section>}
    <section className="config-section project-selection-section"><h3 className="section-label">PROJECT ROOTS</h3>
      <p className="field-hint">Choose the shared roots included in this seed.</p>
      {(["packages", "tests"] as const).map((root) => <label className="root-toggle" key={root}><span>{root}/</span><input type="checkbox" aria-label={`Include ${root} root`} checked={rootPaths[root] !== null} onChange={(event) => setRootEnabled(root, event.target.checked)} /></label>)}
    </section>
    <section className="config-section project-selection-section"><h3 className="section-label">OPTIONAL PROJECT AREAS</h3>
      <p className="field-hint">Clear an area to remove it and its contents from the project.</p>
      {[...optionalChoices.values()].map(({ nodeId, owner, path }) => { const excluded = selection.excluded.some((item) => item.nodeId === nodeId && item.owner === owner); return <label className="root-toggle" key={`${owner}:${nodeId}`}><span>{path.split("/").at(-1)} <small>{owner}</small></span><input type="checkbox" aria-label={`Include optional ${path}`} checked={!excluded} onChange={(event) => toggleExcluded(nodeId, owner, !event.target.checked)} /></label>; })}
    </section>
    <section className="config-section project-selection-section"><h3 className="section-label">EXAMPLE CONTENT</h3>
      {Object.entries(catalog.examples ?? {}).flatMap(([id, example]) => featureNames.map((owner) => { const included = selection.examples.some((item) => item.id === id && item.owner === owner); return <label className="root-toggle" key={`${id}:${owner}`}><span>{example.label} <small>{owner}</small></span><input type="checkbox" aria-label={`Include ${example.label} example for ${owner}`} checked={included} onChange={(event) => toggleExample(id, owner, event.target.checked)} /></label>; }))}
    </section>
    <section className="config-section module-config-section"><h3 className="section-label">MODULES &amp; CAPABILITIES</h3>
      {orderedModuleCards.map(({ id, module, extension, decisions: ownedDecisions }) => {
        const extensionId = extension?.[0];
        const extensionDefinition = extension?.[1];
        const requested = extensionId ? options.extensions[extensionId] : true;
        const prerequisites = architectureRequirementIds(extensionDefinition?.requires);
        const missingRequirements = prerequisites.filter((required) => !activeExtensionIds.has(required));
        const canEnable = missingRequirements.length === 0;
        const presetBlocksExtension = Boolean(extensionId && featureOptions.presets.some((profile) =>
          profile.current && catalog.presets[profile.module]?.requires.includes(extensionId),
        ));
        return <div className="module-card" key={id} role="group" aria-label={module.label}>
          <div className="module-card-heading"><SemanticMark identity={module.identity} /><h4>{module.label}</h4>
            {extensionId && extensionDefinition && <button className="capability-switch" type="button" role="switch" aria-label={extensionDefinition.label} aria-checked={requested} disabled={!canEnable || presetBlocksExtension} data-color={module.identity.color} onClick={() => updateExtension(extensionId, !requested)}><span>{requested ? "On" : "Off"}</span><span className="switch-track" aria-hidden="true"><span className="switch-thumb" /></span></button>}
          </div>
          <p className="module-card-description">{module.description}</p>
          {extensionId && !canEnable && <p className="module-requirement">Enable {missingRequirements.map((requirement) => catalog.extensions[requirement]?.label ?? requirement).join(", ")} first.</p>}
          {extensionId && presetBlocksExtension && <p className="module-requirement">Remove the selected feature profile before turning this capability off.</p>}
          {ownedDecisions.filter(([, definition]) => architectureRequirementsEnabled(definition.requires, options.extensions)).map(([decisionId, definition]) => {
            const selectedValue = decisionRecord.find((decision) => decision.id === decisionId)?.value ?? options.decisions[decisionId] ?? baseline.decisions[decisionId];
            const selectedOption = definition.options[selectedValue];
            const decisionControl = <DecisionSelect label={definition.label} value={selectedValue} options={definition.options} onValueChange={(value) => updateDecision(decisionId, value)} />;
            const affectedIds = decisionRecord.find((decision) => decision.id === decisionId)?.affectedModules ?? [];
            const crossModuleEffects = affectedIds.filter((affectedId) => affectedId !== id);
            return <div className="module-decision" key={decisionId}>
              <div className="module-decision-heading"><SemanticMark identity={definition.identity} /><span>{definition.label}</span><span className="decision-scope">{definition.scope}</span></div>
              {decisionControl}
              <p className="field-hint">{selectedOption?.description ?? definition.description}</p>
              {crossModuleEffects.length > 0 && <div className="influence-chips" role="list" aria-label={`Modules affected by ${definition.label}`}>
                {crossModuleEffects.map((affectedId) => <span className="influence-chip" key={affectedId} role="listitem">{catalog.modules[affectedId] && <SemanticMark identity={catalog.modules[affectedId].identity} className="chip-identity" />}<span>{catalog.modules[affectedId]?.label ?? affectedId}</span></span>)}
              </div>}
            </div>;
          })}
        </div>;
      })}
    </section>
    <div className="sidebar-bottom"><div className="sidebar-tip"><InfoCircledIcon /><p>Changes update the project projection instantly. Your repository stays untouched.</p></div><p className="caption centered">Review or export the full design from Your project.</p></div>
  </div>;
}
