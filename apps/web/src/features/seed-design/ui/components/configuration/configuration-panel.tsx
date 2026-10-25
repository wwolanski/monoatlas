import { ArrowLeftIcon, ResetIcon } from "@radix-ui/react-icons";
import { IconButton, Tabs, Tooltip } from "@radix-ui/themes";
import { clientTestingCatalog } from "@repoatlas/analyzer/architecture";
import { useLayoutEffect, useRef, useState, type ReactElement } from "react";

import { SemanticMark } from "@web/shared/ui/architecture/architecture-visuals.js";
import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { PanelHeading } from "@web/shared/ui/fields.js";

import { ConfigurationModules } from "@web/features/seed-design/ui/components/configuration/configuration-modules.js";
import type { ConfigurationProps } from "@web/features/seed-design/ui/components/configuration/configuration-panel.types.js";
import { ConfigurationPolicyEffects } from "@web/features/seed-design/ui/components/configuration/configuration-policy-effects.js";
import { ConfigurationProject } from "@web/features/seed-design/ui/components/configuration/configuration-project.js";
import { ConfigurationSeedPresetPicker } from "@web/features/seed-design/ui/components/configuration/configuration-seed-preset-picker.js";
import { ConfigurationSeed, ConfigurationStarters } from "@web/features/seed-design/ui/components/configuration/configuration-starters.js";
import { ConfigurationTests } from "@web/features/seed-design/ui/components/configuration/configuration-tests.js";

export function Configuration(props: ConfigurationProps): ReactElement {
  const [category, setCategory] = useState("project");
  const [policyDecision, setPolicyDecision] = useState<{ decisionId: string; owner: string } | null>(null);
  const policyTrigger = useRef<HTMLButtonElement | null>(null);
  const restorePolicyFocus = useRef(false);
  const effects = props.policyModel?.effects.filter((effect) => effect.owner === policyDecision?.owner && effect.origins.some((origin) => origin.decision.id === policyDecision?.decisionId)) ?? [];
  const policyPageOpen = policyDecision !== null && effects.length > 0 && (policyDecision.owner === "repository" || policyDecision.owner === props.featureName.trim());
  if (policyDecision && !policyPageOpen) setPolicyDecision(null);
  useLayoutEffect(() => {
    if (!policyPageOpen && restorePolicyFocus.current) {
      policyTrigger.current?.focus({ preventScroll: true });
      restorePolicyFocus.current = false;
    }
  }, [policyPageOpen]);
  const openPolicyEffects = (decisionId: string, owner: string, trigger: HTMLButtonElement): void => {
    policyTrigger.current = trigger;
    setPolicyDecision({ decisionId, owner });
  };
  const closePolicyEffects = (): void => {
    restorePolicyFocus.current = true;
    setPolicyDecision(null);
  };
  const categories = Object.entries(catalog.configurationCategories);
  const [lastTarget, setLastTarget] = useState(props.configurationTarget);
  const [attentionTarget, setAttentionTarget] = useState(props.configurationTarget);
  if (lastTarget !== props.configurationTarget) {
    setPolicyDecision(null);
    setLastTarget(props.configurationTarget);
    setAttentionTarget(props.configurationTarget);
    const module = props.configurationTarget ? catalog.decisions[props.configurationTarget.decisionId]?.module : undefined;
    const categoryId = Object.entries(catalog.configurationCategories).find(([, definition]) => module && definition.modules.includes(module))?.[0];
    if (categoryId) setCategory(categoryId);
  }
  return <div className="configuration-shell">
    <PanelHeading eyebrow="WORKSPACE" title="Configuration">{policyPageOpen
      ? <Tooltip content="Back to configuration"><IconButton size="1" variant="ghost" color="gray" aria-label="Back to configuration" onClick={closePolicyEffects}><ArrowLeftIcon /></IconButton></Tooltip>
      : <Tooltip content="Reset configuration"><IconButton size="1" variant="ghost" color="gray" aria-label="Reset configuration" onClick={() => { props.reset(); setCategory("project"); }}><ResetIcon /></IconButton></Tooltip>}
    </PanelHeading>
    <div className="configuration-overview" hidden={policyPageOpen}>
    <label className="configuration-owner"><span>Active feature</span><select aria-label="Active feature" value={props.featureName} onChange={(event) => props.selectFeatureName(event.target.value)}>{props.featureNames.map((name) => <option key={name} value={name}>{name || "Unnamed feature"}</option>)}</select></label>
    {props.selectionNotice && <p className="configuration-notice" role="status">{props.selectionNotice} <button type="button" onClick={props.clearSelectionNotice}>Dismiss</button></p>}
    {!props.valid && category !== "project" && <button className="configuration-error" onClick={() => setCategory("project")}>Fix the project configuration in Project to export this design.</button>}
    <Tabs.Root className="configuration-categories" orientation="vertical" value={category} onValueChange={setCategory}>
      <Tabs.List className="configuration-rail" aria-label="Configuration categories">
        {categories.map(([id, definition]) => <Tooltip content={definition.label} side="right" key={id}><Tabs.Trigger className="configuration-category" value={id} aria-label={definition.label}><SemanticMark identity={definition.identity} /><span className="sr-only">{definition.label}</span></Tabs.Trigger></Tooltip>)}
        <Tooltip content={clientTestingCatalog.label} side="right"><Tabs.Trigger className="configuration-category" value="tests" aria-label={clientTestingCatalog.label}><SemanticMark identity={{ icon: clientTestingCatalog.identity.icon, color: clientTestingCatalog.identity.accent }} /><span className="sr-only">{clientTestingCatalog.label}</span></Tabs.Trigger></Tooltip>
      </Tabs.List>
      {categories.map(([id, definition]) => <Tabs.Content className="configuration-content" value={id} key={id}>
        <header className="configuration-category-heading"><h3>{definition.label}</h3><p>{definition.description}</p></header>
        {id === "project" && <ConfigurationProject {...props} />}
        {id === "project" && <ConfigurationStarters {...props} />}
        {id === "seed" && <ConfigurationSeedPresetPicker applySeedPreset={props.applySeedPreset} />}
        {definition.modules.length > 0 && <ConfigurationModules {...props} moduleIds={definition.modules} attentionTarget={attentionTarget} onAttentionAcknowledged={() => setAttentionTarget(null)} onOpenPolicyEffects={openPolicyEffects} />}
        {id === "seed" && <ConfigurationSeed {...props} />}
        <p className="configuration-footer">Changes update the preview. Export the design when ready.</p>
      </Tabs.Content>)}
      <Tabs.Content className="configuration-content" value="tests"><header className="configuration-category-heading"><h3>{clientTestingCatalog.label}</h3><p>{clientTestingCatalog.description}</p></header><ConfigurationTests {...props} /><p className="configuration-footer">Changes update the preview. Export the design when ready.</p></Tabs.Content>
    </Tabs.Root>
    </div>
    {policyPageOpen && policyDecision && <ConfigurationPolicyEffects key={`${policyDecision.owner}:${policyDecision.decisionId}`} decisionId={policyDecision.decisionId} owner={policyDecision.owner} effects={effects} project={props.project} onPolicySelectionChange={props.onPolicySelectionChange} renderRuleReference={props.renderRuleReference} />}
  </div>;
}
