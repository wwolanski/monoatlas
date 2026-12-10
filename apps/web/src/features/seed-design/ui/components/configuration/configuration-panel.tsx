import { ResetIcon } from "@radix-ui/react-icons";
import { IconButton, Tooltip } from "@radix-ui/themes";
import { useLayoutEffect, useRef, useState, type ReactElement } from "react";

import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { PanelHeading } from "@web/shared/ui/components/fields.js";

import { ConfigurationDetail } from "@web/features/seed-design/ui/components/configuration/configuration-detail.js";
import layoutStyles from "@web/features/seed-design/ui/components/configuration/configuration-layout.module.css";
import { ConfigurationModules, ConfigurationModuleSettings } from "@web/features/seed-design/ui/components/configuration/configuration-modules.js";
import type { ConfigurationProps } from "@web/features/seed-design/ui/components/configuration/configuration-panel.types.js";
import { ConfigurationPolicyEffects } from "@web/features/seed-design/ui/components/configuration/configuration-policy-effects.js";
import styles from "@web/features/seed-design/ui/components/configuration/configuration-policy-effects.module.css";
import { ConfigurationProject } from "@web/features/seed-design/ui/components/configuration/configuration-project.js";
import { ConfigurationTabs } from "@web/features/seed-design/ui/components/configuration/configuration-tabs.js";
import { ConfigurationTests } from "@web/features/seed-design/ui/components/configuration/configuration-tests.js";
import { ConfigurationUnitSwitcher } from "@web/features/seed-design/ui/components/configuration/configuration-unit-switcher.js";


const pages = Object.entries(catalog.configurationCategories).filter(([id]) => id !== "seed").map(([id, definition]) => ({
  ...definition, id, description: id === "project" ? "Features, workspace identity and generated paths for this React application." : definition.description,
}));

function targetPage(target: ConfigurationProps["configurationTarget"]): string | undefined {
  const module = target && catalog.decisions[target.decisionId]?.module;
  return pages.find((page) => module && page.modules.includes(module))?.id;
}

export function Configuration(props: ConfigurationProps): ReactElement {
  const targetModule = props.configurationTarget ? catalog.decisions[props.configurationTarget.decisionId]?.module : undefined;
  const [category, setCategory] = useState(() => targetPage(props.configurationTarget) ?? "project");
  const [selectedModule, setSelectedModule] = useState<string | null>(targetModule ?? null);
  const [policyDecision, setPolicyDecision] = useState<{ decisionId: string; owner: string } | null>(null);
  const [lastTarget, setLastTarget] = useState(props.configurationTarget);
  const [attentionTarget, setAttentionTarget] = useState(props.configurationTarget);
  const detailTrigger = useRef<HTMLButtonElement | null>(null);
  const policyTrigger = useRef<HTMLButtonElement | null>(null);
  const detailContent = useRef<HTMLDivElement>(null);
  const policyScrollTop = useRef(0);
  const pendingFocus = useRef<HTMLButtonElement | null>(null);
  const activeModule = selectedModule && !props.repositoryInvalid ? catalog.modules[selectedModule] : null;
  const policyPageOpen = Boolean(activeModule && policyDecision && (policyDecision.owner === "repository" || policyDecision.owner === props.featureName.trim()));
  const effects = props.policyModel?.effects.filter((effect) => effect.owner === policyDecision?.owner && effect.origins.some((origin) => origin.decision?.id === policyDecision?.decisionId)) ?? [];
  if (policyDecision && !policyPageOpen) setPolicyDecision(null);
  useLayoutEffect(() => {
    if (!policyPageOpen && pendingFocus.current && pendingFocus.current === policyTrigger.current && detailContent.current) {
      detailContent.current.scrollTop = policyScrollTop.current;
    }
    pendingFocus.current?.focus({ preventScroll: true });
    pendingFocus.current = null;
  }, [selectedModule, policyPageOpen]);

  const closeDetails = (): void => {
    pendingFocus.current = detailTrigger.current;
    setAttentionTarget(null);
    setPolicyDecision(null);
    setSelectedModule(null);
  };
  const changeCategory = (id: string): void => {
    setPolicyDecision(null);
    setSelectedModule(null);
    setCategory(id);
  };
  const closePolicyEffects = (): void => {
    pendingFocus.current = policyTrigger.current;
    setPolicyDecision(null);
  };
  const togglePolicyEffects = (decisionId: string, owner: string, trigger: HTMLButtonElement): void => {
    if (policyPageOpen && policyDecision?.decisionId === decisionId && policyDecision.owner === owner) {
      closePolicyEffects();
      return;
    }
    policyScrollTop.current = detailContent.current?.scrollTop ?? 0;
    policyTrigger.current = trigger;
    setPolicyDecision({ decisionId, owner });
  };
  if (lastTarget !== props.configurationTarget) {
    setPolicyDecision(null);
    setLastTarget(props.configurationTarget);
    setAttentionTarget(props.configurationTarget);
    const categoryId = targetPage(props.configurationTarget);
    if (categoryId && targetModule) {
      setCategory(categoryId);
      setSelectedModule(targetModule);
    }
  }

  return <div className={`${layoutStyles["configuration-panels"]} ${styles.configurationPanels}`} data-detail-open={Boolean(activeModule)} data-repository-workspace={props.repositoryWorkspace}>
    <div className={layoutStyles["configuration-shell"]} data-testid="configuration-shell">
      <fieldset className={layoutStyles["configuration-body"]} disabled={props.repositoryInvalid}>
        <PanelHeading className={layoutStyles["configuration-panel-heading"]} title="Configuration">
          <div className={layoutStyles["configuration-heading-actions"]}>{props.repositorySaveStatus}<Tooltip content="Reset configuration">
            <IconButton size="1" variant="ghost" color="gray" aria-label="Reset configuration" onClick={() => { props.reset(); changeCategory("project"); }}><ResetIcon /></IconButton>
          </Tooltip></div>
        </PanelHeading>
        {props.repositoryScopeControl}
        <div className={layoutStyles["configuration-overview"]}>
          {category !== "tests" && (category !== "project" || props.featureNames.length > 1) && <ConfigurationUnitSwitcher kind="feature" names={props.featureNames}
            active={props.featureName} onChange={props.selectFeatureName} disabled={!props.valid} />}
          {props.selectionNotice && <p className={layoutStyles["configuration-notice"]} role="status">{props.selectionNotice} <button type="button" onClick={props.clearSelectionNotice}>Dismiss</button></p>}
          {!props.valid && category !== "project" && <button className={layoutStyles["configuration-error"]} onClick={() => changeCategory("project")}>Fix the project configuration in Project to export this design.</button>}
          <ConfigurationTabs value={category} onChange={changeCategory} pages={pages} includeTests>{(id) => {
            if (id === "project") return <ConfigurationProject {...props} />;
            if (id === "tests") return props.repositoryTests ?? <ConfigurationTests {...props} />;
            return <ConfigurationModules {...props} moduleIds={catalog.configurationCategories[id].modules} selectedModule={selectedModule} configureRef={detailTrigger}
              onToggleSettings={(moduleId) => {
                if (selectedModule === moduleId) closeDetails();
                else { setPolicyDecision(null); setSelectedModule(moduleId); }
              }} />;
          }}</ConfigurationTabs>
        </div>
      </fieldset>
    </div>
    {selectedModule && activeModule && <ConfigurationDetail title={`${activeModule.label} settings`}
      context={activeModule.scope === "feature" ? `Feature · ${props.featureName}` : "Application scope"}
      identity={activeModule.identity} onClose={closeDetails}
      back={policyPageOpen ? { label: "Close policy effects", onClick: closePolicyEffects } : undefined}>
      <div ref={detailContent} className={policyPageOpen ? layoutStyles.policyDecision : layoutStyles.detailContent}>
        <ConfigurationModuleSettings key={selectedModule} {...props} moduleId={selectedModule}
          policyFocus={policyPageOpen ? policyDecision : null} attentionTarget={attentionTarget}
          onAttentionAcknowledged={() => setAttentionTarget(null)} onTogglePolicyEffects={togglePolicyEffects} />
      </div>
      {policyPageOpen && policyDecision && <ConfigurationPolicyEffects key={`${policyDecision.owner}:${policyDecision.decisionId}`} decisionId={policyDecision.decisionId}
        owner={policyDecision.owner} effects={effects} project={props.project} previousProject={props.previousProject}
        onPolicySelectionChange={props.onPolicySelectionChange} renderRuleReference={props.renderRuleReference} />}
    </ConfigurationDetail>}
  </div>;
}
