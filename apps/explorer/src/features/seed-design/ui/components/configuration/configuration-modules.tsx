import { explainArchitectureChoice, getArchitectureOptions, getChoiceGuide, getChoiceOptionGuide, isArchitectureDecisionVisible } from "@monoatlas/analyzer/architecture";
import { ArrowRightIcon } from "@radix-ui/react-icons";
import { GitCompareArrows } from "lucide-react";

import { architectureRequirementsEnabled } from "@explorer/shared/lib/architecture-requirements.js";
import { baseline, catalog } from "@explorer/shared/ui/architecture/model/catalog-presentation.js";
import { ArchitectureChoiceSelect } from "@explorer/shared/ui/components/architecture/architecture-choice-select.js";
import { SemanticMark } from "@explorer/shared/ui/components/architecture/architecture-visuals.js";
import { EducationHelp } from "@explorer/shared/ui/components/education-help.js";
import { Entity } from "@explorer/shared/ui/components/entity.js";

import { getSeedDecisionAvailability } from "@explorer/features/seed-design/domain/seed-configuration.js";
import layoutStyles from "@explorer/features/seed-design/ui/components/configuration/configuration-layout.module.css";
import type { ConfigurationProps } from "@explorer/features/seed-design/ui/components/configuration/configuration-panel.types.js";
import styles from "@explorer/features/seed-design/ui/components/configuration/configuration-policy-effects.module.css";
import learn from "@explorer/features/seed-design/ui/components/configuration/learn.module.css";
import { PortsAndAdaptersDeclarations } from "@explorer/features/seed-design/ui/components/configuration/ports-and-adapters-declarations.js";
import { moduleCards } from "@explorer/features/seed-design/ui/model/configuration-modules.js";

import type { ReactElement } from "react";

export function ConfigurationModuleSettings({ moduleId, options, reference, featureName, selection, updatePreset, updateDecision, policyModel, onTogglePolicyEffects, onCompare, decisionRecord = reference.decisionRecord }: ConfigurationProps & {
  moduleId: string;
  onCompare: (id: string) => void;
  onTogglePolicyEffects: (decisionId: string, owner: string, trigger: HTMLButtonElement) => void;
}): ReactElement {
  const { module, extension, ownedDecisions } = moduleCards.get(moduleId)!;
  const featureNode = reference.nodes.find((node) => node.role === "feature") ?? null;
  const normalizedFeatureName = featureNode?.path.split("/").at(-1) ?? featureName.trim();
  const decisionOwner = module.scope === "repository" ? "repository" : normalizedFeatureName;
  const applicationNode = reference.nodes.find((entry) => entry.nodeId === "repository.app");
  const repositoryNode = reference.nodes.find((entry) => entry.owner === "repository" && entry.module === moduleId)
    ?? (applicationNode ? { ...applicationNode, module: moduleId } : null);
  const moduleOptions = module.scope === "feature"
    ? getArchitectureOptions(reference, featureNode, { featureName: normalizedFeatureName })
    : getArchitectureOptions(reference, repositoryNode, {});
  const profile = moduleOptions.presets.find((entry) => entry.module === moduleId);
  const featureExtensions = { ...options.extensions, ...reference.architecture.features[normalizedFeatureName]?.extensions };
  const portsEnabled = featureExtensions["ports-and-adapters"];
  return <div className={layoutStyles.moduleSettings} role="group" aria-label={module.label}>
    {!extension && <p className={learn.lead}>{module.description}</p>}
    {moduleId === "ports-and-adapters" && portsEnabled &&
      <PortsAndAdaptersDeclarations reference={reference} examples={selection.examples} owner={normalizedFeatureName} />}
    {profile && <div className={layoutStyles["configuration-field"]}>
      <div className={layoutStyles["module-decision-heading"]}>
        <span>{module.label} profile</span>
        <EducationHelp label={`About ${module.label} profiles`} title={`${module.label} profiles`} summary="A profile sets local defaults for the selected feature.">
          <p>Enable the capabilities required by a profile before applying it. Removing a profile also clears its local overrides.</p>
        </EducationHelp>
      </div>
      <ArchitectureChoiceSelect label={`${module.label} profile`} value={profile.current?.preset ?? ""} choices={[
        { value: "", label: "No profile" }, ...profile.options.map((option) => ({ value: option.value, label: `${option.label} · v${option.version}`,
          explain: option.available ? undefined : () => explainArchitectureChoice(reference, normalizedFeatureName, { kind: "preset", id: profile.module, value: option.value }, option) })),
      ]} onValueChange={(value) => {
        const selected = profile.options.find((option) => option.value === value);
        updatePreset(profile.module, selected?.value ?? null, selected?.version ?? 1);
      }} />
    </div>}
    {ownedDecisions.filter(([decisionId, definition]) => architectureRequirementsEnabled(definition.requires, featureExtensions) &&
      isArchitectureDecisionVisible(reference, decisionId)).map(([decisionId, definition]) => {
      const currentDecision = decisionRecord.find((decision) => decision.id === decisionId);
      const selectedValue = currentDecision?.value ?? options.decisions[decisionId] ?? baseline.decisions[decisionId];
      const selectedOption = definition.options[selectedValue];
      const resolvedDecision = moduleOptions.decisions.find((decision) => decision.id === decisionId);
      const feature = definition.scope === "feature" ? normalizedFeatureName : undefined;
      const availability = getSeedDecisionAvailability(reference, feature, decisionId, resolvedDecision?.options ?? []);
      const decisionControl = Object.keys(definition.options).length === 1
        ? <div className={layoutStyles["configuration-field"]}><span className={layoutStyles["configuration-field-select"]} aria-label={definition.label}>{selectedOption.label}</span></div>
        : <ArchitectureChoiceSelect label={definition.label} value={selectedValue}
          choices={Object.entries(definition.options).map(([value, option]) => {
            const status = availability.find((entry) => entry.value === value);
            return { value, label: option.label, identity: option.identity,
              explain: status?.available === false ? () => explainArchitectureChoice(reference, feature, { kind: "decision", id: decisionId, value }, status) : undefined };
          })} onValueChange={(value) => updateDecision(decisionId, value)} />;
      const crossModuleEffects = currentDecision?.affectedModules.filter((id) => id !== moduleId) ?? [];
      const effects = policyModel?.effects.filter((effect) => effect.owner === decisionOwner && effect.origins.some((origin) => origin.decision?.id === decisionId)) ?? [];
      return <div className={layoutStyles["module-decision"]} key={decisionId} data-decision-id={decisionId} tabIndex={-1}>
        <div className={layoutStyles["module-decision-heading"]}>
          <Entity kind="decision" size={23} />
          <span>{definition.label}</span>
          <EducationHelp label={`About ${definition.label}`} title={definition.label} summary={getChoiceGuide(decisionId) ?? definition.description}>
            {selectedOption && <p><strong>{selectedOption.label}</strong> · {selectedOption.description}</p>}
            <p>Open Policy effects to see which requirements and checks apply to the current choice.</p>
          </EducationHelp>
        </div>
        {decisionControl}
        {selectedOption && <p className={layoutStyles.optionGuide}>
          {getChoiceOptionGuide(decisionId, selectedValue) ?? selectedOption.description}
        </p>}
        {currentDecision && <details className={layoutStyles.decisionSource}><summary>Decision source</summary>
          <p className={layoutStyles["configuration-field-hint"]}>
            {currentDecision.source === "preset" ? "This value comes from the feature profile." :
              currentDecision.source === "feature" ? "This value is set specifically for " + currentDecision.owner + "." :
                currentDecision.source === "configuration" ? "This value comes from the application settings." : "This is the default for this architecture."}
            {currentDecision.preset && <> Profile · {currentDecision.preset.preset} v{currentDecision.preset.version}</>}
          </p>
        </details>}
        {Object.keys(definition.options).length > 1 &&
          <button className={learn.compare} aria-label={"Compare options for " + definition.label} onClick={() => onCompare(decisionId)}><GitCompareArrows size={15} />Compare options</button>}
        <button className={styles["configuration-policy-link"]} type="button" aria-label={`Policy effects for ${definition.label}`}
          onClick={(event) => onTogglePolicyEffects(decisionId, decisionOwner, event.currentTarget)}>
          <span>Policy effects <span className={styles["configuration-policy-count"]}>{effects.length}</span></span><ArrowRightIcon aria-hidden="true" />
        </button>
        {crossModuleEffects.length > 0 && <div className={layoutStyles["influence-chips"]} role="list" aria-label={`Modules affected by ${definition.label}`}>
          <span className={learn.affects}>Also affects</span>
          {crossModuleEffects.map((id) => <span className={layoutStyles["influence-chip"]} key={id} role="listitem">
            {catalog.modules[id] && <SemanticMark identity={catalog.modules[id].identity} className={`${layoutStyles["configuration-semantic-mark"]} ${layoutStyles["chip-identity"]}`} />}
            <span>{catalog.modules[id]?.label ?? id}</span>
          </span>)}
        </div>}
      </div>;
    })}
  </div>;
}
