import { Cross2Icon, ResetIcon } from "@radix-ui/react-icons";
import { IconButton, Tooltip } from "@radix-ui/themes";
import { clientTestingCatalog } from "@repoatlas/analyzer/architecture";
import { useLayoutEffect, useRef, useState, type ReactElement } from "react";

import { catalog, extensions } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { PanelHeading } from "@web/shared/ui/components/fields.js";

import layoutStyles from "@web/features/seed-design/ui/components/configuration/configuration-layout.module.css";
import { ConfigurationModules } from "@web/features/seed-design/ui/components/configuration/configuration-modules.js";
import type { ConfigurationProps } from "@web/features/seed-design/ui/components/configuration/configuration-panel.types.js";
import { ConfigurationPolicyEffects } from "@web/features/seed-design/ui/components/configuration/configuration-policy-effects.js";
import styles from "@web/features/seed-design/ui/components/configuration/configuration-policy-effects.module.css";
import { ConfigurationProject } from "@web/features/seed-design/ui/components/configuration/configuration-project.js";
import { ConfigurationTabs } from "@web/features/seed-design/ui/components/configuration/configuration-tabs.js";
import { ConfigurationTests } from "@web/features/seed-design/ui/components/configuration/configuration-tests.js";
import { ConfigurationUnitSwitcher } from "@web/features/seed-design/ui/components/configuration/configuration-unit-switcher.js";


const pages = Object.entries(catalog.configurationCategories).filter(([id]) => id !== "seed").map(([id, definition]) => ({
  ...definition, id, description: id === "project" ? "Features, workspace identity and generated paths for this React application." : definition.description,
  instruction: extensions.some(([, extension]) => definition.modules.includes(extension.module)) ? "Capability switches apply at their declared scope. Feature choices apply to the selected feature." : undefined,
}));
const clientPages = [...pages, { id: "tests", label: clientTestingCatalog.label, description: clientTestingCatalog.description,
  identity: { icon: clientTestingCatalog.identity.icon, color: clientTestingCatalog.identity.accent } }];

function targetPage(target: ConfigurationProps["configurationTarget"]): string | undefined {
  const module = target && catalog.decisions[target.decisionId]?.module;
  return pages.find((page) => module && page.modules.includes(module))?.id;
}

export function Configuration(props: ConfigurationProps): ReactElement {
  const [category, setCategory] = useState(() => targetPage(props.configurationTarget) ?? "project");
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
  const [lastTarget, setLastTarget] = useState(props.configurationTarget);
  const [attentionTarget, setAttentionTarget] = useState(props.configurationTarget);
  if (lastTarget !== props.configurationTarget) {
    setPolicyDecision(null);
    setLastTarget(props.configurationTarget);
    setAttentionTarget(props.configurationTarget);
    const categoryId = targetPage(props.configurationTarget);
    if (categoryId) setCategory(categoryId);
  }
  return <div className={`${layoutStyles["configuration-panels"]} ${styles.configurationPanels}`} data-policy-open={policyPageOpen} data-repository-workspace={props.repositoryWorkspace}>
    <div className={`${layoutStyles["configuration-shell"]}`} data-testid="configuration-shell" data-policy-focused={policyPageOpen}>
    <fieldset className={layoutStyles["configuration-body"]} disabled={props.repositoryInvalid}>
    <PanelHeading className={layoutStyles["configuration-panel-heading"]} title="Configuration">
      <div className={layoutStyles["configuration-heading-actions"]}>{props.repositorySaveStatus}<span inert={policyPageOpen} data-policy-muted={policyPageOpen}><Tooltip content="Reset configuration"><IconButton size="1" variant="ghost" color="gray" aria-label="Reset configuration" disabled={policyPageOpen} onClick={() => { props.reset(); setCategory("project"); setPolicyDecision(null); }}><ResetIcon /></IconButton></Tooltip></span></div>
    </PanelHeading>
    {props.repositoryScopeControl}
    <div className={`${layoutStyles["configuration-overview"]}`}>
    {(category !== "project" || props.featureNames.length > 1) && <ConfigurationUnitSwitcher kind="feature" names={props.featureNames} active={props.featureName} onChange={props.selectFeatureName} muted={policyPageOpen} disabled={!props.valid} />}
    {props.selectionNotice && <p className={`${layoutStyles["configuration-notice"]}`} role="status" inert={policyPageOpen} data-policy-muted={policyPageOpen}>{props.selectionNotice} <button type="button" onClick={props.clearSelectionNotice}>Dismiss</button></p>}
    {!props.valid && category !== "project" && <button className={`${layoutStyles["configuration-error"]}`} inert={policyPageOpen} data-policy-muted={policyPageOpen} onClick={() => setCategory("project")}>Fix the project configuration in Project to export this design.</button>}
    <ConfigurationTabs value={category} onChange={setCategory} pages={clientPages} muted={policyPageOpen}>{(id) => <>
      {id === "project" && <div inert={policyPageOpen} data-policy-muted={policyPageOpen}><ConfigurationProject {...props} /></div>}
      {id === "tests" ? <ConfigurationTests {...props} /> : <ConfigurationModules {...props} moduleIds={catalog.configurationCategories[id].modules} policyFocus={policyPageOpen ? policyDecision : null} attentionTarget={attentionTarget} onAttentionAcknowledged={() => setAttentionTarget(null)} onTogglePolicyEffects={togglePolicyEffects} />}
    </>}</ConfigurationTabs>
    </div>
    </fieldset>
    </div>
    <div className={`${styles["configuration-policy-panel"]}`} data-testid="configuration-policy-panel" inert={!policyPageOpen}>
      {policyPageOpen && policyDecision && <>
        <PanelHeading className={layoutStyles["configuration-panel-heading"]} title="Policy effects"><Tooltip content="Close policy effects"><IconButton size="1" variant="ghost" color="gray" aria-label="Close policy effects" onClick={closePolicyEffects}><Cross2Icon /></IconButton></Tooltip></PanelHeading>
        <ConfigurationPolicyEffects key={`${policyDecision.owner}:${policyDecision.decisionId}`} decisionId={policyDecision.decisionId} owner={policyDecision.owner} effects={effects} project={props.project} previousProject={props.previousProject} onPolicySelectionChange={props.onPolicySelectionChange} renderRuleReference={props.renderRuleReference} />
      </>}
    </div>
  </div>;
}
