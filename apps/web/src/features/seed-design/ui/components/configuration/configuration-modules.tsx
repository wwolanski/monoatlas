import { ArrowRightIcon } from "@radix-ui/react-icons";
import { getArchitectureOptions } from "@repoatlas/analyzer/architecture";

import { architectureRequirementIds, architectureRequirementsEnabled } from "@web/shared/lib/architecture-requirements.js";
import { ArchitectureChoiceSelect } from "@web/shared/ui/architecture/architecture-choice-select.js";
import { SemanticMark } from "@web/shared/ui/architecture/architecture-visuals.js";
import { ChoiceInfo } from "@web/shared/ui/architecture/choice-explanation-dialog.js";
import { baseline, catalog, decisions, extensions } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { explainArchitectureChoice } from "@web/shared/ui/architecture/model/choice-explanation.js";
import { isArchitectureDecisionRelevant } from "@web/shared/ui/architecture/model/decision-visibility.js";

import { getSeedDecisionAvailability } from "@web/features/seed-design/domain/seed-configuration.js";
import type { ConfigurationProps } from "@web/features/seed-design/ui/components/configuration/configuration-panel.types.js";


import type { ReactElement } from "react";

import "@web/features/seed-design/ui/components/configuration/configuration-policy-effects.css";

export function ConfigurationModules({ moduleIds, options, reference, featureName, updatePreset, updateDecision, updateExtension, policyModel, onTogglePolicyEffects, policyFocus = null, attentionTarget, onAttentionAcknowledged, decisionRecord = [] }: ConfigurationProps & { moduleIds: readonly string[]; policyFocus?: { decisionId: string; owner: string } | null; attentionTarget?: ConfigurationProps["configurationTarget"]; onAttentionAcknowledged?: () => void; onTogglePolicyEffects?: (decisionId: string, owner: string, trigger: HTMLButtonElement) => void }): ReactElement {
  const activeExtensionIds = new Set(extensions.filter(([id]) => options.extensions[id]).map(([id]) => id));
  const moduleCards = moduleIds.map((id) => ({
    id,
    module: catalog.modules[id],
    extension: extensions.find(([, definition]) => definition.module === id),
    decisions: decisions.filter(([, definition]) => definition.module === id && definition.scope === catalog.modules[id].scope),
  })).filter(({ extension, decisions: ownedDecisions }) => extension || ownedDecisions.length > 0);
  const orderedModuleCards = [
    ...moduleCards.filter(({ extension }) => extension),
    ...moduleCards.filter(({ extension }) => !extension),
  ];
  const featureNode = reference.nodes.find((node) => node.role === "feature");
  const normalizedFeatureName = featureNode?.path.split("/").at(-1) ?? featureName.trim();
  const featureOptions = getArchitectureOptions(reference, featureNode ?? null, { featureName: normalizedFeatureName });
  return <>
    <section className="config-section module-config-section">
      {moduleCards.some(({ extension }) => extension) && <p className="field-hint" data-policy-muted={policyFocus !== null}>Capability switches apply at their declared scope. Feature choices apply to the selected feature.</p>}
      {orderedModuleCards.map(({ id, module, extension, decisions: ownedDecisions }) => {
        const moduleNode = module.scope === "repository"
          ? reference.nodes.find((node) => node.owner === "repository" && node.module === id) ??
            reference.nodes.find((node) => node.nodeId === "repository.app") ?? null
          : featureNode ?? null;
        const moduleOptions = getArchitectureOptions(reference, moduleNode,
          module.scope === "repository" && id === "global-state" ? {} : { featureName: normalizedFeatureName });
        const extensionId = extension?.[0];
        const extensionDefinition = extension?.[1];
        const requested = extensionId ? options.extensions[extensionId] : true;
        const prerequisites = architectureRequirementIds(extensionDefinition?.requires);
        const missingRequirements = prerequisites.filter((required) => !activeExtensionIds.has(required));
        const canEnable = missingRequirements.length === 0;
        const muted = policyFocus !== null && catalog.decisions[policyFocus.decisionId].module !== id;
        return <div className="module-card" key={id} role="group" aria-label={module.label} inert={muted} data-policy-muted={muted}>
          <div inert={policyFocus !== null} data-policy-muted={!muted && policyFocus !== null}>
          <div className="module-card-heading"><SemanticMark identity={module.identity} /><h4>{module.label}</h4>
            {extensionId && !canEnable && <ChoiceInfo label={`${extensionDefinition?.label} capability`} explain={() => explainArchitectureChoice(reference, module.scope === "repository" ? undefined : normalizedFeatureName,
              { kind: "extension", id: extensionId, value: true }, { value: true, available: false, requires: prerequisites,
                reasons: [{ code: "extension-required", message: `Enable required extensions: ${missingRequirements.join(", ")}.` }] })} />}
            {extensionId && extensionDefinition && <button className="capability-switch" type="button" role="switch" aria-label={extensionDefinition.label} aria-checked={requested} disabled={!canEnable} data-color={module.identity.color} onClick={() => updateExtension(extensionId, !requested)}><span>{requested ? "On" : "Off"}</span><span className="switch-track" aria-hidden="true"><span className="switch-thumb" /></span></button>}
          </div>
          <p className="module-card-description">{module.description}</p>
          <p className="field-hint">{module.scope === "repository" ? "Repository-wide choices stay the same when you switch the active feature." : `Choices below apply to ${normalizedFeatureName}.`}</p>
          </div>
          {ownedDecisions.filter(([decisionId, definition]) => architectureRequirementsEnabled(definition.requires, options.extensions) &&
            isArchitectureDecisionRelevant(decisionId, moduleOptions)).map(([decisionId, definition]) => {
            const selectedValue = decisionRecord.find((decision) => decision.id === decisionId)?.value ?? options.decisions[decisionId] ?? baseline.decisions[decisionId];
            const selectedOption = definition.options[selectedValue];
            const resolvedDecision = moduleOptions.decisions.find((decision) => decision.id === decisionId);
            const availability = getSeedDecisionAvailability(reference, normalizedFeatureName, decisionId, resolvedDecision?.options ?? []);
            const isAttentionTarget = attentionTarget?.decisionId === decisionId && attentionTarget.owner === (definition.scope === "repository" ? "repository" : normalizedFeatureName);
            const decisionControl = Object.keys(definition.options).length === 1
              ? <div className="field"><span className="field-select" aria-label={definition.label}>{selectedOption.label}</span></div>
              : <ArchitectureChoiceSelect label={definition.label} value={selectedValue} attention={isAttentionTarget && onAttentionAcknowledged ? { revision: attentionTarget.revision, onAcknowledge: onAttentionAcknowledged } : undefined} choices={Object.entries(definition.options).map(([value, option]) => {
              const status = availability.find((entry) => entry.value === value);
              return { value, label: option.label, identity: option.identity,
                explain: status?.available === false ? () => explainArchitectureChoice(reference, definition.scope === "repository" ? undefined : normalizedFeatureName, { kind: "decision", id: decisionId, value }, status) : undefined };
            })} onValueChange={(value) => updateDecision(decisionId, value)} />;
            const affectedIds = decisionRecord.find((decision) => decision.id === decisionId)?.affectedModules ?? [];
            const crossModuleEffects = affectedIds.filter((affectedId) => affectedId !== id);
            const currentDecision = decisionRecord.find((decision) => decision.id === decisionId);
            const effects = policyModel?.effects.filter((effect) => effect.owner === (definition.scope === "repository" ? "repository" : normalizedFeatureName) && effect.origins.some((origin) => origin.decision.id === decisionId)) ?? [];
            const focused = policyFocus?.decisionId === decisionId && policyFocus.owner === (definition.scope === "repository" ? "repository" : normalizedFeatureName);
            const mutedDecision = policyFocus !== null && !focused;
            return <div className="module-decision" key={decisionId} data-decision-id={decisionId} data-policy-focused={focused} data-policy-muted={!muted && mutedDecision} inert={mutedDecision} tabIndex={-1}>
              <div className="module-decision-heading"><SemanticMark identity={definition.identity} /><span>{definition.label}</span><span className="decision-scope">{definition.scope}</span></div>
              {decisionControl}
              <p className="field-hint">{selectedOption?.description ?? definition.description}</p>
              {currentDecision && <p className="field-hint">Effective value: {currentDecision.value} · {currentDecision.scope}: {currentDecision.owner} · source: {currentDecision.source}{currentDecision.preset ? ` (${currentDecision.preset.preset}@${currentDecision.preset.version})` : ""}</p>}
              {onTogglePolicyEffects && <button className="configuration-policy-link" type="button" aria-label={`Policy effects for ${definition.label}`} aria-expanded={focused} onClick={(event) => onTogglePolicyEffects(decisionId, definition.scope === "repository" ? "repository" : normalizedFeatureName, event.currentTarget)}>
                <span>Policy effects <span className="configuration-policy-count">{effects.length}</span></span><ArrowRightIcon aria-hidden="true" />
              </button>}
              {crossModuleEffects.length > 0 && <div className="influence-chips" role="list" aria-label={`Modules affected by ${definition.label}`}>
                {crossModuleEffects.map((affectedId) => <span className="influence-chip" key={affectedId} role="listitem">{catalog.modules[affectedId] && <SemanticMark identity={catalog.modules[affectedId].identity} className="chip-identity" />}<span>{catalog.modules[affectedId]?.label ?? affectedId}</span></span>)}
              </div>}
            </div>;
          })}
        </div>;
      })}
    </section>
    {moduleIds.some((module) => catalog.modules[module]?.scope === "feature") && featureOptions.presets.some((profile) => moduleIds.includes(profile.module)) && <section className="config-section profile-config-section" inert={policyFocus !== null} data-policy-muted={policyFocus !== null}><h3 className="section-label">FEATURE PROFILES</h3>
      {featureOptions.presets.filter((profile) => moduleIds.includes(profile.module)).map((profile) => <div className="field" key={profile.module}>
        <span className="field-label">{catalog.modules[profile.module]?.label ?? profile.module} profile</span>
        <ArchitectureChoiceSelect label={`${catalog.modules[profile.module]?.label ?? profile.module} profile`} value={profile.current?.preset ?? ""} choices={[
          { value: "", label: "No profile" }, ...profile.options.map((option) => ({ value: option.value, label: `${option.label} · v${option.version}`,
            explain: option.available ? undefined : () => explainArchitectureChoice(reference, normalizedFeatureName, { kind: "preset", id: profile.module, value: option.value }, option) })),
        ]} onValueChange={(value) => { const selected = profile.options.find((option) => option.value === value); updatePreset(profile.module, selected?.value ?? null, selected?.version ?? 1); }} />
        <p className="field-hint">Selects local defaults for this feature. It does not enable required capabilities automatically. Removing the profile also clears its local overrides.</p>
      </div>)}
    </section>}
  </>;
}
