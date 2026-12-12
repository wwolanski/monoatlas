import { explainArchitectureChoice, getArchitectureOptions, getChoiceGuide, getChoiceOptionGuide, isArchitectureDecisionVisible } from "@monoatlas/analyzer/architecture";
import { ChevronDown, GitCompareArrows, Route } from "lucide-react";
import { useRef, useState } from "react";

import { architectureRequirementsEnabled } from "@explorer/shared/lib/architecture-requirements.js";
import { baseline, catalog } from "@explorer/shared/ui/architecture/model/catalog-presentation.js";
import { ArchitectureChoiceSelect } from "@explorer/shared/ui/components/architecture/architecture-choice-select.js";
import { Toggle } from "@explorer/shared/ui/components/controls.js";
import { EducationHelp } from "@explorer/shared/ui/components/education-help.js";
import { Entity } from "@explorer/shared/ui/components/entity.js";

import { getSeedDecisionAvailability } from "@explorer/features/seed-design/domain/seed-configuration.js";
import layoutStyles from "@explorer/features/seed-design/ui/components/configuration/configuration-layout.module.css";
import styles from "@explorer/features/seed-design/ui/components/configuration/configuration-modules.module.css";
import type { ConfigurationProps } from "@explorer/features/seed-design/ui/components/configuration/configuration-panel.types.js";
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
  const container = useRef<HTMLDivElement>(null);
  const [guided, setGuided] = useState(true);
  const visible = ownedDecisions.filter(([id, definition]) => architectureRequirementsEnabled(definition.requires, featureExtensions) &&
    isArchitectureDecisionVisible(reference, id));
  const canCompare = visible.some(([, field]) => Object.keys(field.options).length > 1);
  return <div ref={container} className={styles.settings} role="group" aria-label={module.label}>
    {!extension && <p className={learn.lead}>{module.description}</p>}
    {moduleId === "ports-and-adapters" && portsEnabled &&
      <PortsAndAdaptersDeclarations reference={reference} examples={selection.examples} owner={normalizedFeatureName} />}
    {profile && <div className={styles.profile}>
      <div className={styles.title}>
        <Entity kind="profile" size={24} /><h3>{module.label} profile</h3>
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
    {visible.length > 0 && <div className={styles.toolbar}>
      <div className={styles.index}>
        <Entity kind="decision" size={24} /><h3>{visible.length === 1 ? "Decision" : "Decisions"} <span>{visible.length}</span></h3>
        {visible.length > 2 && <><ChevronDown size={14} />
          <select aria-label="Jump to decision" value="" onChange={(event) => {
            const card = container.current?.querySelector<HTMLElement>(`[data-decision-id="${event.target.value}"]`);
            card?.scrollIntoView({ block: "start" });
            (card?.querySelector<HTMLElement>('[role="combobox"]') ?? card)?.focus({ preventScroll: true });
          }}>
            <option value="" disabled>Jump to decision</option>
            {visible.map(([id, field]) => <option key={id} value={id}>{field.label}</option>)}
          </select>
        </>}
      </div>
      {visible.length > 1 && <label>Guidance<Toggle label="Show decision guidance" checked={guided} onChange={setGuided} /></label>}
    </div>}
    {canCompare && <p className={styles.tip}>Selections apply immediately. Use Compare to preview changes first.</p>}
    {visible.map(([decisionId, definition]) => {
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
      return <section className={styles.card} key={decisionId} data-decision-id={decisionId} tabIndex={-1} aria-label={definition.label}>
        <div className={styles.title}>
          <Entity kind={decisionId} size={26} />
          <h4>{definition.label}</h4>
          <EducationHelp label={`About ${definition.label}`} title={definition.label} summary={getChoiceGuide(decisionId) ?? definition.description}>
            {selectedOption && <p><strong>{selectedOption.label}</strong> · {selectedOption.description}</p>}
            {currentDecision && <p><strong>Decision source</strong><br />
              {currentDecision.source === "preset" ? "This value comes from the feature profile." :
                currentDecision.source === "feature" ? "This value is set specifically for " + currentDecision.owner + "." :
                  currentDecision.source === "configuration" ? "This value comes from the application settings." : "This is the default for this architecture."}
              {currentDecision.preset && <> Profile · {currentDecision.preset.preset} v{currentDecision.preset.version}</>}
            </p>}
            <p>Open Policy effects to see the requirements and checks linked to this choice.</p>
          </EducationHelp>
        </div>
        {decisionControl}
        {(guided || visible.length === 1) && selectedOption && <p className={styles.description}>
          {getChoiceOptionGuide(decisionId, selectedValue) ?? selectedOption.description}
        </p>}
        {crossModuleEffects.length > 0 && <div className={styles.affects} aria-label={`Modules affected by ${definition.label}`}>
          Also affects {crossModuleEffects.map((id) => <span key={id}><Entity kind={id} size={18} />{catalog.modules[id]?.label ?? id}</span>)}
        </div>}
        <div className={styles.links}>
          {Object.keys(definition.options).length > 1 &&
            <button type="button" aria-label={"Compare options for " + definition.label} onClick={() => onCompare(decisionId)}>
              <GitCompareArrows size={15} />Compare</button>}
          <button type="button" aria-label={`Policy effects for ${definition.label}`}
            onClick={(event) => onTogglePolicyEffects(decisionId, decisionOwner, event.currentTarget)}>
            <Route size={14} />Policy effects <span>{effects.length}</span>
          </button>
        </div>
      </section>;
    })}
  </div>;
}
