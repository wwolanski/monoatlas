import { InfoCircledIcon, LayersIcon, ResetIcon } from "@radix-ui/react-icons";
import { IconButton, TextField, Tooltip } from "@radix-ui/themes";
import { getArchitectureOptions } from "@repoatlas/analyzer/architecture";
import { type ReactElement } from "react";

import { PanelHeading, StatusBadge } from "@web/shared/ui/fields.js";

import { architectureRequirementIds, architectureRequirementsEnabled } from "@web/features/structure/domain/architecture-requirements.js";
import { SeedDialog } from "@web/features/structure/ui/seed-dialog.js";
import { baseline, catalog, decisions, extensions } from "@web/features/structure/ui/structure-model.js";
import { DecisionSelect, SemanticMark } from "@web/features/structure/ui/structure-visuals.js";

import type { ArchitectureDecisionRecord, ArchitectureModuleRecord, ArchitectureSelections, DecisionReferenceArchitecture } from "@repoatlas/analyzer/architecture";

interface ConfigurationProps { featureName: string; setFeatureName: (name: string) => void; options: ArchitectureSelections; reference: DecisionReferenceArchitecture; updateDecision: (id: string, value: string) => void; updateExtension: (id: string, enabled: boolean) => void; updatePreset: (module: string, preset: string | null, version?: number) => void; moduleRecord?: ArchitectureModuleRecord[]; decisionRecord?: ArchitectureDecisionRecord[]; valid: boolean; reset: () => void; }

export function Configuration({ featureName, setFeatureName, options, reference, updateDecision, updateExtension, updatePreset, moduleRecord = [], decisionRecord = [], valid, reset }: ConfigurationProps): ReactElement {
  const activeExtensionIds = new Set(moduleRecord.filter((module) => module.enabled).flatMap((module) =>
    extensions.filter(([, definition]) => definition.module === module.id).map(([id]) => id),
  ));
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
  return <div className="sidebar-inner">
    <PanelHeading eyebrow="WORKSPACE" title="Configuration"><Tooltip content="Reset configuration"><IconButton size="1" variant="ghost" color="gray" aria-label="Reset configuration" onClick={reset}><ResetIcon /></IconButton></Tooltip></PanelHeading>
    <div className="profile-card"><span className="profile-icon"><LayersIcon /></span><div><strong>Feature layered</strong><span>Decision-based architecture</span></div><StatusBadge>v{catalog.version}</StatusBadge></div>
    <section className="config-section"><h3 className="section-label">MODULE</h3>
      <label className="field"><span className="field-label">Feature name</span><TextField.Root aria-label="Feature name" value={featureName} onChange={(event) => setFeatureName(event.target.value)} aria-invalid={!valid} aria-describedby={!valid ? "feature-error" : undefined} placeholder="orders" /></label>
      {!valid ? <p className="field-error" id="feature-error" role="alert">Start with a letter. Use letters, numbers, hyphens or underscores.</p> : <p className="field-hint">One business capability, one owner.</p>}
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
    <div className="sidebar-bottom"><div className="sidebar-tip"><InfoCircledIcon /><p>Changes update the reference instantly. Your repository stays untouched.</p></div><SeedDialog featureName={featureName.trim()} options={options} reference={reference} disabled={!valid} /><p className="caption centered">Ready to scaffold with <code>repoatlas seed</code></p></div>
  </div>;
}
