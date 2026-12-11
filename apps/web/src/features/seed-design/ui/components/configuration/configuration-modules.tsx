import { getArchitectureOptions } from "@monoatlas/analyzer/architecture";
import { ArrowRightIcon } from "@radix-ui/react-icons";
import { Switch } from "@radix-ui/themes";

import { architectureRequirementIds, architectureRequirementsEnabled } from "@web/shared/lib/architecture-requirements.js";
import { baseline, catalog, decisions, extensions } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { explainArchitectureChoice } from "@web/shared/ui/architecture/model/choice-explanation.js";
import { isArchitectureDecisionRelevant } from "@web/shared/ui/architecture/model/decision-visibility.js";
import { ArchitectureChoiceSelect } from "@web/shared/ui/components/architecture/architecture-choice-select.js";
import { SemanticMark } from "@web/shared/ui/components/architecture/architecture-visuals.js";
import { ChoiceInfo } from "@web/shared/ui/components/architecture/choice-explanation-dialog.js";
import { EducationHelp } from "@web/shared/ui/components/education-help.js";

import { getSeedDecisionAvailability } from "@web/features/seed-design/domain/seed-configuration.js";
import { ConfigurationItem } from "@web/features/seed-design/ui/components/configuration/configuration-item.js";
import layoutStyles from "@web/features/seed-design/ui/components/configuration/configuration-layout.module.css";
import type { ConfigurationProps } from "@web/features/seed-design/ui/components/configuration/configuration-panel.types.js";
import styles from "@web/features/seed-design/ui/components/configuration/configuration-policy-effects.module.css";
import { PortsAndAdaptersDeclarations } from "@web/features/seed-design/ui/components/configuration/ports-and-adapters-declarations.js";

import type { ReactElement, Ref } from "react";

const moduleCards = new Map(Object.entries(catalog.modules).flatMap(([id, module]) => {
  const extension = extensions.find(([, definition]) => definition.module === id);
  const ownedDecisions = decisions.filter(([, definition]) => definition.module === id && definition.scope === module.scope);
  const hasProfile = Object.values(catalog.presets).some((preset) => preset.module === id);
  return extension || ownedDecisions.length || hasProfile ? [[id, { module, extension, ownedDecisions, hasProfile }] as const] : [];
}));

export function ConfigurationModules({ moduleIds, options, reference, project, featureName, updateExtension, selectedModule, configureRef, onToggleSettings }: Pick<ConfigurationProps, "options" | "reference" | "project" | "featureName" | "updateExtension"> & {
  moduleIds: readonly string[];
  selectedModule: string | null;
  configureRef: Ref<HTMLButtonElement>;
  onToggleSettings: (id: string) => void;
}): ReactElement | null {
  const enabledExtensions = new Set(extensions.filter(([id]) => options.extensions[id]).map(([id]) => id));
  const owner = featureName.trim();
  const ids = moduleIds.filter((id) => moduleCards.has(id));
  if (!ids.length) return null;
  return <div className={layoutStyles.itemList}>
    {ids.map((id) => {
      const { module, extension, hasProfile } = moduleCards.get(id)!;
      const [extensionId, definition] = extension ?? [];
      const local = extensionId === "ports-and-adapters";
      const requested = extensionId ? (local ? reference.architecture.features[owner]?.extensions?.[extensionId] : undefined)
        ?? options.extensions[extensionId] : true;
      const prerequisites = architectureRequirementIds(definition?.requires);
      const missing = prerequisites.filter((required) => !enabledExtensions.has(required));
      const scope = module.scope === "feature" ? owner : "Application";
      const status = extensionId ? requested ? "On" : "Off" : "";
      const transportConsumers = id === "transport" ? project.references.filter(({ flows }) =>
        flows.some(({ from, to }) => from === "backend-integration" && to === id)).length : undefined;
      const unusedTransport = transportConsumers === 0;
      const summary = transportConsumers === undefined
        ? status ? `${scope} · ${status}` : scope
        : `${scope} · ${unusedTransport ? "No active integrations" : `Used by ${transportConsumers} ${transportConsumers === 1 ? "feature" : "features"}`}`;
      return <ConfigurationItem key={id} label={module.label} identity={module.identity}
        summary={summary} muted={!requested || unusedTransport}
        open={selectedModule === id} configureRef={selectedModule === id ? configureRef : undefined}
        onConfigure={requested || hasProfile || selectedModule === id ? () => onToggleSettings(id) : undefined}
        actions={<>
          <EducationHelp label={`About ${module.label}`} title={module.label}
            summary={module.description.split(/(?<=\.) /)[0]}>
            {module.description.includes(". ") && <p>{module.description.slice(module.description.indexOf(". ") + 2)}</p>}
            <p>{id === "transport" ? "This policy applies to features with Backend integration enabled. You can choose transport ownership before enabling the integration."
              : module.scope === "feature" ? "These settings apply to the feature selected in Configuration. Switch features to inspect or edit their values." : "These settings apply to the selected application across all its features."}</p>
          </EducationHelp>
          {extensionId && definition && <>
            {missing.length > 0 && <ChoiceInfo label={`${definition.label} capability`} explain={() => explainArchitectureChoice(reference, module.scope === "repository" ? undefined : owner,
              { kind: "extension", id: extensionId, value: true }, { value: true, available: false, requires: prerequisites,
                reasons: [{ code: "extension-required", message: `Enable required extensions: ${missing.join(", ")}.` }] })} />}
            <Switch size="1" type="button" aria-label={definition.label} checked={requested} disabled={missing.length > 0}
              onCheckedChange={(checked) => {
                updateExtension(extensionId, checked, local ? owner : undefined);
                if (!checked && !hasProfile && selectedModule === id) onToggleSettings(id);
              }} />
          </>}
        </>} />;
    })}
  </div>;
}

export function ConfigurationModuleSettings({ moduleId, options, reference, featureName, selection, updatePreset, updateDecision, policyModel, onTogglePolicyEffects, policyFocus, attentionTarget, onAttentionAcknowledged, decisionRecord = [] }: ConfigurationProps & {
  moduleId: string;
  policyFocus: { decisionId: string; owner: string } | null;
  attentionTarget?: ConfigurationProps["configurationTarget"];
  onAttentionAcknowledged: () => void;
  onTogglePolicyEffects: (decisionId: string, owner: string, trigger: HTMLButtonElement) => void;
}): ReactElement {
  const { module, ownedDecisions } = moduleCards.get(moduleId)!;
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
    {!policyFocus && moduleId === "ports-and-adapters" && portsEnabled &&
      <PortsAndAdaptersDeclarations reference={reference} examples={selection.examples} owner={normalizedFeatureName} />}
    {!policyFocus && profile && <div className={layoutStyles["configuration-field"]}>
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
      isArchitectureDecisionRelevant(decisionId, moduleOptions)).map(([decisionId, definition]) => {
      const currentDecision = decisionRecord.find((decision) => decision.id === decisionId);
      const selectedValue = currentDecision?.value ?? options.decisions[decisionId] ?? baseline.decisions[decisionId];
      const selectedOption = definition.options[selectedValue];
      const resolvedDecision = moduleOptions.decisions.find((decision) => decision.id === decisionId);
      const feature = definition.scope === "feature" ? normalizedFeatureName : undefined;
      const availability = getSeedDecisionAvailability(reference, feature, decisionId, resolvedDecision?.options ?? []);
      const isAttentionTarget = attentionTarget?.decisionId === decisionId && attentionTarget.owner === decisionOwner;
      const decisionControl = Object.keys(definition.options).length === 1
        ? <div className={layoutStyles["configuration-field"]}><span className={layoutStyles["configuration-field-select"]} aria-label={definition.label}>{selectedOption.label}</span></div>
        : <ArchitectureChoiceSelect label={definition.label} value={selectedValue}
          attention={isAttentionTarget ? { revision: attentionTarget.revision, onAcknowledge: onAttentionAcknowledged } : undefined}
          choices={Object.entries(definition.options).map(([value, option]) => {
            const status = availability.find((entry) => entry.value === value);
            return { value, label: option.label, identity: option.identity,
              explain: status?.available === false ? () => explainArchitectureChoice(reference, feature, { kind: "decision", id: decisionId, value }, status) : undefined };
          })} onValueChange={(value) => updateDecision(decisionId, value)} />;
      const crossModuleEffects = currentDecision?.affectedModules.filter((id) => id !== moduleId) ?? [];
      const effects = policyModel?.effects.filter((effect) => effect.owner === decisionOwner && effect.origins.some((origin) => origin.decision?.id === decisionId)) ?? [];
      const focused = policyFocus?.decisionId === decisionId && policyFocus.owner === decisionOwner;
      return <div className={layoutStyles["module-decision"]} key={decisionId} data-decision-id={decisionId} data-policy-focused={focused} hidden={policyFocus !== null && !focused} tabIndex={-1}>
        <div className={layoutStyles["module-decision-heading"]}>
          <SemanticMark className={layoutStyles["configuration-semantic-mark"]} identity={definition.identity} testId="module-decision-mark" />
          <span>{definition.label}</span>
          <EducationHelp label={`About ${definition.label}`} title={definition.label} summary={definition.description}>
            {selectedOption && <p><strong>{selectedOption.label}</strong> · {selectedOption.description}</p>}
            <p>Open Policy effects to see which requirements and checks apply to the current choice.</p>
          </EducationHelp>
        </div>
        {decisionControl}
        {!focused && currentDecision && <details className={layoutStyles.decisionSource}><summary>Decision source</summary>
          <p className={layoutStyles["configuration-field-hint"]}>Effective value: {currentDecision.value} · {currentDecision.scope}: {currentDecision.owner} · source: {currentDecision.source}{currentDecision.preset ? ` (${currentDecision.preset.preset}@${currentDecision.preset.version})` : ""}</p>
        </details>}
        <button className={styles["configuration-policy-link"]} type="button" aria-label={`Policy effects for ${definition.label}`} aria-expanded={focused}
          onClick={(event) => onTogglePolicyEffects(decisionId, decisionOwner, event.currentTarget)}>
          <span>Policy effects <span className={styles["configuration-policy-count"]}>{effects.length}</span></span><ArrowRightIcon aria-hidden="true" />
        </button>
        {!focused && crossModuleEffects.length > 0 && <div className={layoutStyles["influence-chips"]} role="list" aria-label={`Modules affected by ${definition.label}`}>
          {crossModuleEffects.map((id) => <span className={layoutStyles["influence-chip"]} key={id} role="listitem">
            {catalog.modules[id] && <SemanticMark identity={catalog.modules[id].identity} className={`${layoutStyles["configuration-semantic-mark"]} ${layoutStyles["chip-identity"]}`} />}
            <span>{catalog.modules[id]?.label ?? id}</span>
          </span>)}
        </div>}
      </div>;
    })}
  </div>;
}
