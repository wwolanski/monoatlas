import { ArrowRightIcon } from "@radix-ui/react-icons";
import { getArchitectureOptions } from "@repoatlas/analyzer/architecture";
import { useMemo, type ReactElement } from "react";

import { architectureRequirementIds, architectureRequirementsEnabled } from "@web/shared/lib/architecture-requirements.js";
import { baseline, catalog, decisions, extensions } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { explainArchitectureChoice } from "@web/shared/ui/architecture/model/choice-explanation.js";
import { isArchitectureDecisionRelevant } from "@web/shared/ui/architecture/model/decision-visibility.js";
import { ArchitectureChoiceSelect } from "@web/shared/ui/components/architecture/architecture-choice-select.js";
import { SemanticMark } from "@web/shared/ui/components/architecture/architecture-visuals.js";
import { ChoiceInfo } from "@web/shared/ui/components/architecture/choice-explanation-dialog.js";

import { getSeedDecisionAvailability } from "@web/features/seed-design/domain/seed-configuration.js";
import layoutStyles from "@web/features/seed-design/ui/components/configuration/configuration-layout.module.css";
import type { ConfigurationProps } from "@web/features/seed-design/ui/components/configuration/configuration-panel.types.js";
import styles from "@web/features/seed-design/ui/components/configuration/configuration-policy-effects.module.css";
import { PortsAndAdaptersDeclarations } from "@web/features/seed-design/ui/components/configuration/ports-and-adapters-declarations.js";




export function ConfigurationModules({ moduleIds, options, reference, featureName, selection, updatePreset, updateDecision, updateExtension, policyModel, onTogglePolicyEffects, policyFocus = null, attentionTarget, onAttentionAcknowledged, decisionRecord = [] }: ConfigurationProps & { moduleIds: readonly string[]; policyFocus?: { decisionId: string; owner: string } | null; attentionTarget?: ConfigurationProps["configurationTarget"]; onAttentionAcknowledged?: () => void; onTogglePolicyEffects?: (decisionId: string, owner: string, trigger: HTMLButtonElement) => void }): ReactElement {
  const activeExtensionIds = new Set(extensions.filter(([id]) => options.extensions[id]).map(([id]) => id));
  const moduleCards = useMemo(() => moduleIds.map((id) => {
    const extension = extensions.find(([, definition]) => definition.module === id);
    const module = catalog.modules[id] ?? extension?.[1];
    return {
      id,
      module,
      extension,
      decisions: decisions.filter(([, definition]) => definition.module === id && definition.scope === module?.scope),
    };
  }).filter(({ module, extension, decisions: ownedDecisions }) => module && (extension || ownedDecisions.length > 0)), [moduleIds]);
  const orderedModuleCards = useMemo(() => [
    ...moduleCards.filter(({ extension }) => extension),
    ...moduleCards.filter(({ extension }) => !extension),
  ], [moduleCards]);
  const featureNode = useMemo(() => reference.nodes.find((node) => node.role === "feature"), [reference]);
  const normalizedFeatureName = featureNode?.path.split("/").at(-1) ?? featureName.trim();
  const hasFeatureModules = moduleIds.some((id) => catalog.modules[id]?.scope === "feature");
  const featureOptions = useMemo(() => hasFeatureModules
    ? getArchitectureOptions(reference, featureNode ?? null, { featureName: normalizedFeatureName }) : null,
  [hasFeatureModules, reference, featureNode, normalizedFeatureName]);
  const moduleOptionsById = useMemo(() => {
    const result = new Map<string, ReturnType<typeof getArchitectureOptions>>();
    for (const { id, module, decisions: ownedDecisions } of orderedModuleCards) {
      if (!ownedDecisions.length) continue;
      if (module.scope === "feature" && featureOptions) {
        result.set(id, featureOptions);
        continue;
      }
      const node = module.scope === "repository"
        ? reference.nodes.find((entry) => entry.owner === "repository" && entry.module === id) ?? (() => {
          const applicationNode = reference.nodes.find((entry) => entry.nodeId === "repository.app");
          return applicationNode ? { ...applicationNode, module: id } : null;
        })()
        : featureNode ?? null;
      result.set(id, getArchitectureOptions(reference, node, module.scope === "repository" ? {} : { featureName: normalizedFeatureName }));
    }
    return result;
  }, [orderedModuleCards, reference, featureNode, normalizedFeatureName, featureOptions]);
  return <>
    <section className={`${layoutStyles["configuration-section"]} ${layoutStyles["module-config-section"]}`}>
      {orderedModuleCards.map(({ id, module, extension, decisions: ownedDecisions }) => {
        const moduleOptions = moduleOptionsById.get(id);
        const extensionId = extension?.[0];
        const extensionDefinition = extension?.[1];
        const localFeatureExtension = extensionId === "ports-and-adapters";
        const requested = extensionId
          ? localFeatureExtension
            ? reference.architecture.features[normalizedFeatureName]?.extensions?.[extensionId] ?? options.extensions[extensionId]
            : options.extensions[extensionId]
          : true;
        const prerequisites = architectureRequirementIds(extensionDefinition?.requires);
        const missingRequirements = prerequisites.filter((required) => !activeExtensionIds.has(required));
        const canEnable = missingRequirements.length === 0;
        const muted = policyFocus !== null && catalog.decisions[policyFocus.decisionId].module !== id;
        return <div className={`${layoutStyles["module-card"]}`} key={id} role="group" aria-label={module.label} inert={muted} data-policy-muted={muted}>
          <div inert={policyFocus !== null} data-policy-muted={!muted && policyFocus !== null}>
          <div className={`${layoutStyles["module-card-heading"]}`}><SemanticMark className={layoutStyles["configuration-semantic-mark"]} identity={module.identity} /><h4>{module.label}</h4>
            {extensionId && !canEnable && <ChoiceInfo label={`${extensionDefinition?.label} capability`} explain={() => explainArchitectureChoice(reference, module.scope === "repository" ? undefined : normalizedFeatureName,
              { kind: "extension", id: extensionId, value: true }, { value: true, available: false, requires: prerequisites,
                reasons: [{ code: "extension-required", message: `Enable required extensions: ${missingRequirements.join(", ")}.` }] })} />}
            {extensionId && extensionDefinition && <button className={`${layoutStyles["capability-switch"]}`} type="button" role="switch" aria-label={extensionDefinition.label} aria-checked={requested} disabled={!canEnable} data-color={module.identity.color} onClick={() => updateExtension(extensionId, !requested, localFeatureExtension ? normalizedFeatureName : undefined)}><span>{requested ? "On" : "Off"}</span><span className={`${layoutStyles["switch-track"]}`} aria-hidden="true"><span className={`${layoutStyles["switch-thumb"]}`} /></span></button>}
          </div>
          <p className={`${layoutStyles["module-card-description"]}`}>{module.description}</p>
          {id === "ports-and-adapters" && requested && <PortsAndAdaptersDeclarations reference={reference} examples={selection.examples} owner={normalizedFeatureName} />}
          <p className={layoutStyles["configuration-field-hint"]}>{module.scope === "repository" ? "Repository-wide choices stay the same when you switch the active feature." : `Choices below apply to ${normalizedFeatureName}.`}</p>
          </div>
          {ownedDecisions.filter(([decisionId, definition]) => architectureRequirementsEnabled(definition.requires, options.extensions) &&
            moduleOptions && isArchitectureDecisionRelevant(decisionId, moduleOptions)).map(([decisionId, definition]) => {
            if (!moduleOptions) return null;
            const selectedValue = decisionRecord.find((decision) => decision.id === decisionId)?.value ?? options.decisions[decisionId] ?? baseline.decisions[decisionId];
            const selectedOption = definition.options[selectedValue];
            const resolvedDecision = moduleOptions.decisions.find((decision) => decision.id === decisionId);
            const availability = getSeedDecisionAvailability(reference,
              definition.scope === "repository" ? undefined : normalizedFeatureName,
              decisionId, resolvedDecision?.options ?? []);
            const decisionOwner = definition.scope === "repository" ? "repository" : normalizedFeatureName;
            const isAttentionTarget = attentionTarget?.decisionId === decisionId && attentionTarget.owner === decisionOwner;
            const decisionControl = Object.keys(definition.options).length === 1
              ? <div className={layoutStyles["configuration-field"]}><span className={layoutStyles["configuration-field-select"]} aria-label={definition.label}>{selectedOption.label}</span></div>
              : <ArchitectureChoiceSelect label={definition.label} value={selectedValue} attention={isAttentionTarget && onAttentionAcknowledged ? { revision: attentionTarget.revision, onAcknowledge: onAttentionAcknowledged } : undefined} choices={Object.entries(definition.options).map(([value, option]) => {
              const status = availability.find((entry) => entry.value === value);
              return { value, label: option.label, identity: option.identity,
                explain: status?.available === false ? () => explainArchitectureChoice(reference, definition.scope === "repository" ? undefined : normalizedFeatureName, { kind: "decision", id: decisionId, value }, status) : undefined };
            })} onValueChange={(value) => updateDecision(decisionId, value)} />;
            const affectedIds = decisionRecord.find((decision) => decision.id === decisionId)?.affectedModules ?? [];
            const crossModuleEffects = affectedIds.filter((affectedId) => affectedId !== id);
            const currentDecision = decisionRecord.find((decision) => decision.id === decisionId);
            const effects = policyModel?.effects.filter((effect) => effect.owner === (definition.scope === "repository" ? "repository" : normalizedFeatureName) && effect.origins.some((origin) => origin.decision?.id === decisionId)) ?? [];
            const focused = policyFocus?.decisionId === decisionId && policyFocus.owner === (definition.scope === "repository" ? "repository" : normalizedFeatureName);
            const mutedDecision = policyFocus !== null && !focused;
            return <div className={`${layoutStyles["module-decision"]}`} key={decisionId} data-decision-id={decisionId} data-policy-focused={focused} data-policy-muted={!muted && mutedDecision} inert={mutedDecision} tabIndex={-1}>
              <div className={`${layoutStyles["module-decision-heading"]}`}><SemanticMark className={layoutStyles["configuration-semantic-mark"]} identity={definition.identity} testId="module-decision-mark" /><span>{definition.label}</span><span className={`${layoutStyles["decision-scope"]}`}>{definition.scope}</span></div>
              {decisionControl}
              <p className={layoutStyles["configuration-field-hint"]}>{selectedOption?.description ?? definition.description}</p>
              {currentDecision && <p className={layoutStyles["configuration-field-hint"]}>Effective value: {currentDecision.value} · {currentDecision.scope}: {currentDecision.owner} · source: {currentDecision.source}{currentDecision.preset ? ` (${currentDecision.preset.preset}@${currentDecision.preset.version})` : ""}</p>}
              {onTogglePolicyEffects && <button className={`${styles["configuration-policy-link"]}`} type="button" aria-label={`Policy effects for ${definition.label}`} aria-expanded={focused} onClick={(event) => onTogglePolicyEffects(decisionId, decisionOwner, event.currentTarget)}>
                <span>Policy effects <span className={`${styles["configuration-policy-count"]}`}>{effects.length}</span></span><ArrowRightIcon aria-hidden="true" />
              </button>}
              {crossModuleEffects.length > 0 && <div className={`${layoutStyles["influence-chips"]}`} role="list" aria-label={`Modules affected by ${definition.label}`}>
                {crossModuleEffects.map((affectedId) => <span className={`${layoutStyles["influence-chip"]}`} key={affectedId} role="listitem">{catalog.modules[affectedId] && <SemanticMark identity={catalog.modules[affectedId].identity} className={`${layoutStyles["configuration-semantic-mark"]} ${layoutStyles["chip-identity"]}`} />}<span>{catalog.modules[affectedId]?.label ?? affectedId}</span></span>)}
              </div>}
            </div>;
          })}
        </div>;
      })}
    </section>
    {hasFeatureModules && featureOptions?.presets.some((profile) => moduleIds.includes(profile.module)) && <section className={`${layoutStyles["configuration-section"]} ${layoutStyles["profile-config-section"]}`} inert={policyFocus !== null} data-policy-muted={policyFocus !== null}><h3 className={layoutStyles["configuration-section-label"]}>FEATURE PROFILES</h3>
      {featureOptions.presets.filter((profile) => moduleIds.includes(profile.module)).map((profile) => <div className={layoutStyles["configuration-field"]} key={profile.module}>
        <span className={layoutStyles["configuration-field-label"]}>{catalog.modules[profile.module]?.label ?? profile.module} profile</span>
        <ArchitectureChoiceSelect label={`${catalog.modules[profile.module]?.label ?? profile.module} profile`} value={profile.current?.preset ?? ""} choices={[
          { value: "", label: "No profile" }, ...profile.options.map((option) => ({ value: option.value, label: `${option.label} · v${option.version}`,
            explain: option.available ? undefined : () => explainArchitectureChoice(reference, normalizedFeatureName, { kind: "preset", id: profile.module, value: option.value }, option) })),
        ]} onValueChange={(value) => { const selected = profile.options.find((option) => option.value === value); updatePreset(profile.module, selected?.value ?? null, selected?.version ?? 1); }} />
        <p className={layoutStyles["configuration-field-hint"]}>Selects local defaults for this feature. It does not enable required capabilities automatically. Removing the profile also clears its local overrides.</p>
      </div>)}
    </section>}
  </>;
}
