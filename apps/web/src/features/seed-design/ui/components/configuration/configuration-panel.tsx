import { Cross2Icon, ResetIcon } from "@radix-ui/react-icons";
import { IconButton, Tabs, Tooltip } from "@radix-ui/themes";
import { clientTestingCatalog } from "@repoatlas/analyzer/architecture";
import { useLayoutEffect, useRef, useState, type ReactElement } from "react";

import { catalog, extensions } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { SemanticMark } from "@web/shared/ui/components/architecture/architecture-visuals.js";
import { PanelHeading } from "@web/shared/ui/components/fields.js";
import { SectionHeading } from "@web/shared/ui/components/section-heading.js";

import layoutStyles from "@web/features/seed-design/ui/components/configuration/configuration-layout.module.css";
import { ConfigurationModules } from "@web/features/seed-design/ui/components/configuration/configuration-modules.js";
import type { ConfigurationProps } from "@web/features/seed-design/ui/components/configuration/configuration-panel.types.js";
import { ConfigurationPolicyEffects } from "@web/features/seed-design/ui/components/configuration/configuration-policy-effects.js";
import styles from "@web/features/seed-design/ui/components/configuration/configuration-policy-effects.module.css";
import { ConfigurationProject } from "@web/features/seed-design/ui/components/configuration/configuration-project.js";
import { ConfigurationSeedPresetPicker } from "@web/features/seed-design/ui/components/configuration/configuration-seed-preset-picker.js";
import { ConfigurationSeed, ConfigurationStarters } from "@web/features/seed-design/ui/components/configuration/configuration-starters.js";
import { ConfigurationTests } from "@web/features/seed-design/ui/components/configuration/configuration-tests.js";


export function Configuration(props: ConfigurationProps): ReactElement {
  const [category, setCategory] = useState("project");
  const [policyDecision, setPolicyDecision] = useState<{ decisionId: string; owner: string } | null>(null);
  const policyTrigger = useRef<HTMLButtonElement | null>(null);
  const restorePolicyFocus = useRef(false);
  const effects = props.policyModel?.effects.filter((effect) => effect.owner === policyDecision?.owner && effect.origins.some((origin) => origin.decision?.id === policyDecision?.decisionId)) ?? [];
  const policyPageOpen = policyDecision !== null && (policyDecision.owner === "repository" || policyDecision.owner === props.featureName.trim());
  if (policyDecision && !policyPageOpen) setPolicyDecision(null);
  useLayoutEffect(() => {
    if (!policyPageOpen && restorePolicyFocus.current) {
      policyTrigger.current?.focus({ preventScroll: true });
      restorePolicyFocus.current = false;
    }
  }, [policyPageOpen]);
  const closePolicyEffects = (): void => {
    restorePolicyFocus.current = true;
    setPolicyDecision(null);
  };
  const togglePolicyEffects = (decisionId: string, owner: string, trigger: HTMLButtonElement): void => {
    if (policyPageOpen && policyDecision?.decisionId === decisionId && policyDecision.owner === owner) {
      closePolicyEffects();
      return;
    }
    policyTrigger.current = trigger;
    setPolicyDecision({ decisionId, owner });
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
  return <div className={`${layoutStyles["configuration-panels"]} ${styles.configurationPanels}`} data-policy-open={policyPageOpen} data-repository-workspace={props.repositoryWorkspace}>
    <div className={`${layoutStyles["configuration-shell"]}`} data-testid="configuration-shell" data-policy-focused={policyPageOpen}>
    <fieldset className={layoutStyles["configuration-body"]} disabled={props.repositoryInvalid}>
    <PanelHeading className={layoutStyles["configuration-panel-heading"]} eyebrow="WORKSPACE" title="Configuration">
      <span inert={policyPageOpen} data-policy-muted={policyPageOpen}><Tooltip content="Reset configuration"><IconButton size="1" variant="ghost" color="gray" aria-label="Reset configuration" disabled={policyPageOpen} onClick={() => { props.reset(); setCategory("project"); setPolicyDecision(null); }}><ResetIcon /></IconButton></Tooltip></span>
    </PanelHeading>
    {props.repositoryScopeControl}
    <div className={`${layoutStyles["configuration-overview"]}`}>
    <label className={`${layoutStyles["configuration-owner"]}`} inert={policyPageOpen} data-policy-muted={policyPageOpen}><span>Active feature</span><select aria-label="Active feature" value={props.featureName} onChange={(event) => props.selectFeatureName(event.target.value)}>{props.featureNames.map((name) => <option key={name} value={name}>{name || "Unnamed feature"}</option>)}</select></label>
    {props.selectionNotice && <p className={`${layoutStyles["configuration-notice"]}`} role="status" inert={policyPageOpen} data-policy-muted={policyPageOpen}>{props.selectionNotice} <button type="button" onClick={props.clearSelectionNotice}>Dismiss</button></p>}
    {!props.valid && category !== "project" && <button className={`${layoutStyles["configuration-error"]}`} inert={policyPageOpen} data-policy-muted={policyPageOpen} onClick={() => setCategory("project")}>Fix the project configuration in Project to export this design.</button>}
    <Tabs.Root className={`${layoutStyles["configuration-categories"]}`} orientation="vertical" value={category} onValueChange={setCategory}>
      <Tabs.List className={`${layoutStyles["configuration-rail"]}`} data-testid="configuration-rail" aria-label="Configuration categories" inert={policyPageOpen} data-policy-muted={policyPageOpen}>
        {categories.map(([id, definition]) => <Tooltip content={definition.label} side="right" key={id}><Tabs.Trigger className={`${layoutStyles["configuration-category"]}`} value={id} aria-label={definition.label}><SemanticMark className={`${layoutStyles["configuration-semantic-mark"]} ${layoutStyles["configuration-rail-semantic-mark"]}`} identity={definition.identity} /></Tabs.Trigger></Tooltip>)}
        <Tooltip content={clientTestingCatalog.label} side="right"><Tabs.Trigger className={`${layoutStyles["configuration-category"]}`} value="tests" aria-label={clientTestingCatalog.label}><SemanticMark className={`${layoutStyles["configuration-semantic-mark"]} ${layoutStyles["configuration-rail-semantic-mark"]}`} identity={{ icon: clientTestingCatalog.identity.icon, color: clientTestingCatalog.identity.accent }} /></Tabs.Trigger></Tooltip>
      </Tabs.List>
      {categories.map(([id, definition]) => <Tabs.Content className={`${layoutStyles["configuration-content"]}`} value={id} key={id}>
        <SectionHeading className={layoutStyles["configuration-category-heading"]} title={definition.label} description={definition.description} instruction={extensions.some(([, extension]) => definition.modules.includes(extension.module)) ? "Capability switches apply at their declared scope. Feature choices apply to the selected feature." : undefined} data-policy-muted={policyPageOpen} />
        {id === "project" && <div inert={policyPageOpen} data-policy-muted={policyPageOpen}><ConfigurationProject {...props} /><ConfigurationStarters {...props} /></div>}
        {id === "seed" && <div inert={policyPageOpen} data-policy-muted={policyPageOpen}><ConfigurationSeedPresetPicker applySeedPreset={props.applySeedPreset} /></div>}
        {definition.modules.length > 0 && <ConfigurationModules {...props} moduleIds={definition.modules} policyFocus={policyPageOpen ? policyDecision : null} attentionTarget={attentionTarget} onAttentionAcknowledged={() => setAttentionTarget(null)} onTogglePolicyEffects={togglePolicyEffects} />}
        {id === "seed" && <div inert={policyPageOpen} data-policy-muted={policyPageOpen}><ConfigurationSeed {...props} /></div>}
        <p className={`${layoutStyles["configuration-footer"]}`} data-policy-muted={policyPageOpen}>Changes update the preview. Export the design when ready.</p>
      </Tabs.Content>)}
      <Tabs.Content className={`${layoutStyles["configuration-content"]}`} value="tests"><SectionHeading className={layoutStyles["configuration-category-heading"]} title={clientTestingCatalog.label} description={clientTestingCatalog.description} /><ConfigurationTests {...props} /><p className={`${layoutStyles["configuration-footer"]}`}>Changes update the preview. Export the design when ready.</p></Tabs.Content>
    </Tabs.Root>
    </div>
    </fieldset>
    </div>
    <div className={`${styles["configuration-policy-panel"]}`} data-testid="configuration-policy-panel" inert={!policyPageOpen}>
      {policyPageOpen && policyDecision && <>
        <PanelHeading className={layoutStyles["configuration-panel-heading"]} eyebrow="CONFIGURATION" title="Policy effects"><Tooltip content="Close policy effects"><IconButton size="1" variant="ghost" color="gray" aria-label="Close policy effects" onClick={closePolicyEffects}><Cross2Icon /></IconButton></Tooltip></PanelHeading>
        <ConfigurationPolicyEffects key={`${policyDecision.owner}:${policyDecision.decisionId}`} decisionId={policyDecision.decisionId} owner={policyDecision.owner} effects={effects} project={props.project} previousProject={props.previousProject} onPolicySelectionChange={props.onPolicySelectionChange} renderRuleReference={props.renderRuleReference} />
      </>}
    </div>
  </div>;
}
