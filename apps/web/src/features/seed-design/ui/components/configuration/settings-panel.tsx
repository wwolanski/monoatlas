import { isArchitectureDecisionVisible } from "@monoatlas/analyzer/architecture";
import { ChevronRight, Settings } from "lucide-react";

import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { Entity } from "@web/shared/ui/components/entity.js";

import { ConfigurationDetail } from "@web/features/seed-design/ui/components/configuration/configuration-detail.js";
import layout from "@web/features/seed-design/ui/components/configuration/configuration-layout.module.css";
import { ConfigurationModuleSettings } from "@web/features/seed-design/ui/components/configuration/configuration-modules.js";
import type { ConfigurationProps } from "@web/features/seed-design/ui/components/configuration/configuration-panel.types.js";
import { ConfigurationPolicyEffects } from "@web/features/seed-design/ui/components/configuration/configuration-policy-effects.js";
import { ConfigurationProject } from "@web/features/seed-design/ui/components/configuration/configuration-project.js";
import { ConfigurationTests } from "@web/features/seed-design/ui/components/configuration/configuration-tests.js";
import { DecisionPreview, ExtensionGuide } from "@web/features/seed-design/ui/components/configuration/decision-preview.js";
import styles from "@web/features/seed-design/ui/components/configuration/learn.module.css";
import type { Panel } from "@web/features/seed-design/ui/components/configuration/settings-panel.types.js";
import { moduleCards } from "@web/features/seed-design/ui/model/configuration-modules.js";

import type { ReactElement } from "react";

function destination(id: string): Panel {
  return catalog.decisions[id] ? { kind: "decision", id } : { kind: "module", id: catalog.extensions[id]?.module ?? id };
}

export function SettingsPanel({ props, panel, open, back, close }: {
  props: ConfigurationProps; panel: Panel; open: (next: Panel) => void; back?: () => void; close: () => void;
}): ReactElement {
  const { featureName, reference, project, policyModel, previousProject, onPolicySelectionChange, renderRuleReference } = props;
  const id = "id" in panel ? panel.id : panel.kind;
  const decision = catalog.decisions[id];
  const moduleId = decision?.module ?? id;
  const module = moduleCards.get(moduleId);
  const group = catalog.configurationCategories[id];
  const extension = module?.extension;
  const scope = module?.module.scope;
  const owner = scope === "repository" ? "repository" : featureName.trim();
  const title = panel.kind === "project" ? "Application settings" : panel.kind === "tests" ? "Testing" :
    panel.kind === "group" ? group.label + " decisions" : panel.kind === "policy" ? "Policy effects" :
      panel.kind === "decision" ? decision.label : (extension?.[1].label ?? module?.module.label) + " settings";
  const context = panel.kind === "group" ? "Decisions" : panel.kind === "policy" ? "Decision · " + (module?.module.label ?? decision.label) :
    panel.kind === "decision" ? [module?.module.label, scope === "feature" ? featureName : "Whole app"].join(" · ") :
    panel.kind === "module" && extension ? "Extension settings · " + (scope === "feature" ? featureName : "Whole app") :
      scope === "feature" ? "Choices for " + featureName : "Application · " + (props.repositoryApplicationId ?? "Client");
  const effects = policyModel?.effects.filter((effect) => effect.owner === owner && effect.origins.some((origin) => origin.decision?.id === id)) ?? [];
  const isPolicy = panel.kind === "policy";
  const integrations = project.references.flatMap((item) => {
    const linked = item.flows.some((flow) => flow.from === "backend-integration" && flow.to === "transport");
    const feature = item.nodes.find((node) => node.role === "feature");
    return linked && feature ? [feature.owner] : [];
  });
  const usage = integrations.length ? `Used by ${integrations.length} ${integrations.length === 1 ? "feature" : "features"}` : "No active integrations";
  return <ConfigurationDetail title={title} context={context} heading={panel.kind === "module" ? extension?.[1].label : undefined}
    mark={<Entity kind={isPolicy ? "effect" : decision ? "decision" : extension?.[0] ?? id} size={35} />}
    onClose={close} back={back && { label: "Back to previous settings", onClick: back }}>
    {isPolicy ? <ConfigurationPolicyEffects decisionId={id} owner={owner} effects={effects} project={project}
      previousProject={previousProject} onPolicySelectionChange={onPolicySelectionChange} renderRuleReference={renderRuleReference} /> :
      <div className={layout.detailContent} data-settings-scroll="">
        {panel.kind === "project" && <div className={layout["configuration-content"]}><ConfigurationProject {...props} /></div>}
        {panel.kind === "tests" && (props.repositoryTests ?? <ConfigurationTests {...props} />)}
        {panel.kind === "group" && <>
          <p className={styles.lead}>{group.description}</p>
          {group.modules.map((key) => {
            const item = moduleCards.get(key);
            if (!item) return null;
            const active = item.ownedDecisions.filter(([choice]) => reference.decisionRecord.some((entry) => entry.id === choice && entry.active) && isArchitectureDecisionVisible(reference, choice));
            return <section className={styles.group} key={key} data-unused={key === "transport" && !integrations.length}>
              <button type="button" aria-label={"Configure " + item.module.label} onClick={() => open({ kind: "module", id: key })}>
                <Entity kind={item.extension?.[0] ?? key} />{item.module.label}<Settings size={15} /></button>
              {key === "transport" && <p>{usage}</p>}
              {!active.length && item.extension && <p>Enable {item.extension[1].label} to choose how it works.</p>}
              {active.map(([choice, field]) => {
                const current = reference.decisionRecord.find((entry) => entry.id === choice);
                return <button type="button" key={choice} onClick={() => open({ kind: "decision", id: choice })}>
                  <span>{field.label}<small>{current && field.options[current.value]?.label}</small></span><ChevronRight size={15} /></button>;
              })}
            </section>;
          })}
        </>}
        {panel.kind === "decision" && <DecisionPreview key={owner} {...props} id={id} open={(target) => open(destination(target))}
          effects={() => open({ kind: "policy", id })} />}
        {panel.kind === "module" && module && <>
          {extension && <ExtensionGuide {...props} id={extension[0]} open={(target) => open(destination(target))} />}
          {moduleId === "transport" && <button type="button" className={styles.relation} onClick={() => open(destination("backend-integration"))}>
            <Entity kind="backend-integration" /><span>{usage}
              <small>{integrations.length ? integrations.join(", ") : "Enable Backend integration to send requests through this client."}</small>
            </span><ChevronRight size={15} /></button>}
          <ConfigurationModuleSettings key={owner} {...props} moduleId={moduleId}
            onCompare={(target) => open({ kind: "decision", id: target })}
            onTogglePolicyEffects={(target) => open({ kind: "policy", id: target })} />
        </>}
      </div>}
  </ConfigurationDetail>;
}
