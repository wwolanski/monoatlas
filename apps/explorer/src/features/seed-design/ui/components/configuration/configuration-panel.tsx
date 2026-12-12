import { getChoiceGuide, isArchitectureDecisionVisible } from "@monoatlas/analyzer/architecture";
import { Button, Dialog, IconButton, Tooltip } from "@radix-ui/themes";
import { ChevronRight, CircleHelp, RotateCcw, Settings, SlidersHorizontal } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";

import { architectureRequirementIds } from "@explorer/shared/lib/architecture-requirements.js";
import { catalog, extensions } from "@explorer/shared/ui/architecture/model/catalog-presentation.js";
import { Toggle } from "@explorer/shared/ui/components/controls.js";
import { Entity } from "@explorer/shared/ui/components/entity.js";
import { HelpButton } from "@explorer/shared/ui/components/help-button.js";

import { ConfigurationDetail } from "@explorer/features/seed-design/ui/components/configuration/configuration-detail.js";
import layout from "@explorer/features/seed-design/ui/components/configuration/configuration-layout.module.css";
import { ConfigurationModuleSettings } from "@explorer/features/seed-design/ui/components/configuration/configuration-modules.js";
import type { ConfigurationProps } from "@explorer/features/seed-design/ui/components/configuration/configuration-panel.types.js";
import { ConfigurationPolicyEffects } from "@explorer/features/seed-design/ui/components/configuration/configuration-policy-effects.js";
import policy from "@explorer/features/seed-design/ui/components/configuration/configuration-policy-effects.module.css";
import { ConfigurationProject } from "@explorer/features/seed-design/ui/components/configuration/configuration-project.js";
import { ConfigurationTests } from "@explorer/features/seed-design/ui/components/configuration/configuration-tests.js";
import { ConfigurationUnitSwitcher } from "@explorer/features/seed-design/ui/components/configuration/configuration-unit-switcher.js";
import { DecisionPreview, ExtensionGuide } from "@explorer/features/seed-design/ui/components/configuration/decision-preview.js";
import styles from "@explorer/features/seed-design/ui/components/configuration/learn.module.css";
import { moduleCards } from "@explorer/features/seed-design/ui/model/configuration-modules.js";

const groups = Object.entries(catalog.configurationCategories).filter(([, group]) => group.modules.some((id) => moduleCards.has(id)));
type Panel = { kind: "group" | "module" | "decision" | "policy"; id: string } | { kind: "project" | "tests" };
function destination(id: string): Panel {
  return catalog.decisions[id] ? { kind: "decision", id } : { kind: "module", id: catalog.extensions[id]?.module ?? id };
}

function SettingsPanel({ props, panel, open, back, close }: {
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
    scope === "feature" ? "Choices for " + featureName : "Application · " + (props.repositoryApplicationId ?? "Client");
  const effects = policyModel?.effects.filter((effect) => effect.owner === owner && effect.origins.some((origin) => origin.decision?.id === id)) ?? [];
  const isPolicy = panel.kind === "policy";
  const integrations = project.references.flatMap((item) => {
    const linked = item.flows.some((flow) => flow.from === "backend-integration" && flow.to === "transport");
    const feature = item.nodes.find((node) => node.role === "feature");
    return linked && feature ? [feature.owner] : [];
  });
  const usage = integrations.length ? `Used by ${integrations.length} ${integrations.length === 1 ? "feature" : "features"}` : "No active integrations";
  return <ConfigurationDetail title={title} context={context}
    mark={<Entity kind={isPolicy ? "effect" : panel.kind === "project" ? "project" : decision ? "decision" : extension?.[0] ?? id} size={35} />}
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
              <button aria-label={"Configure " + item.module.label} onClick={() => open({ kind: "module", id: key })}>
                <Entity kind={item.extension?.[0] ?? key} />{item.module.label}<Settings size={15} /></button>
              {key === "transport" && <p>{usage}</p>}
              {!active.length && item.extension && <p>Enable {item.extension[1].label} to choose how it works.</p>}
              {active.map(([choice, field]) => {
                const current = reference.decisionRecord.find((entry) => entry.id === choice);
                return <button key={choice} onClick={() => open({ kind: "decision", id: choice })}>
                  <span>{field.label}<small>{current && field.options[current.value]?.label}</small></span><ChevronRight size={15} /></button>;
              })}
            </section>;
          })}
        </>}
        {panel.kind === "decision" && <DecisionPreview key={owner} {...props} id={id} open={(target) => open(destination(target))}
          effects={() => open({ kind: "policy", id })} />}
        {panel.kind === "module" && module && <>
          {extension && <ExtensionGuide {...props} id={extension[0]} open={(target) => open(destination(target))} />}
          {moduleId === "transport" && <button className={styles.relation} onClick={() => open(destination("backend-integration"))}>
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

export function Configuration(props: ConfigurationProps): ReactElement {
  const { reference, configurationTarget, featureName, repositoryInvalid } = props;
  const [stack, setStack] = useState<Panel[]>([]);
  const [target, setTarget] = useState<ConfigurationProps["configurationTarget"]>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const controls = useRef<HTMLFieldSetElement>(null);
  useLayoutEffect(() => {
    if (!target) return;
    const moduleId = catalog.decisions[target.decisionId]?.module ?? catalog.extensions[target.decisionId]?.module;
    const key = moduleCards.get(moduleId)?.extension?.[0] ?? groups.find(([, group]) => group.modules.includes(moduleId))?.[0];
    const control = controls.current?.querySelector<HTMLElement>(`[data-setting="${key}"]`);
    trigger.current = target.returnTo?.isConnected ? target.returnTo : control ?? null;
  }, [target]);
  const [previousOwner, setPreviousOwner] = useState(featureName);
  if (previousOwner !== featureName) {
    setPreviousOwner(featureName);
    const invalid = stack.findIndex((entry) => (entry.kind === "decision" || entry.kind === "policy") &&
      !reference.decisionRecord.some(({ id, active }) => id === entry.id && active && isArchitectureDecisionVisible(reference, id)));
    if (invalid > 0) setStack(stack.slice(0, invalid));
    else if (invalid === 0 && "id" in stack[0]) setStack([{ kind: "module", id: catalog.decisions[stack[0].id].module }]);
  }
  if (configurationTarget !== target) {
    setTarget(configurationTarget);
    if (configurationTarget) setStack([destination(configurationTarget.decisionId)]);
  }
  const panel = repositoryInvalid ? undefined : stack.at(-1);
  const invokers = useRef<HTMLElement[]>([]);
  const pendingFocus = useRef<HTMLElement | null>(null);
  const close = () => {
    pendingFocus.current = trigger.current;
    setStack([]);
  };
  const back = () => {
    pendingFocus.current = invokers.current[stack.length - 1];
    setStack(stack.slice(0, -1));
  };
  useLayoutEffect(() => {
    pendingFocus.current?.focus({ preventScroll: stack.length > 0 });
    pendingFocus.current = null;
  }, [stack]);
  const select = (next: Panel, button: HTMLElement) => {
    if (JSON.stringify(panel) === JSON.stringify(next)) { close(); return; }
    trigger.current = button;
    setStack([next]);
  };
  useEffect(() => {
    if (!panel) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector('[role="dialog"], [role="alertdialog"]')) {
        pendingFocus.current = trigger.current;
        setStack([]);
      }
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [panel]);
  const active = new Set(reference.extensionRecord.filter(({ enabled }) => enabled).map(({ id }) => id));
  return <div className={layout["configuration-panels"] + " " + policy.configurationPanels} data-detail-open={Boolean(panel)} data-repository-workspace="true">
    <div className={layout["configuration-shell"]} data-testid="configuration-shell">
      <header className={styles.header}><SlidersHorizontal size={18} /><h1>Configuration</h1>{props.repositorySaveStatus}
        <Dialog.Root>
          <Tooltip content="Reset configuration"><Dialog.Trigger><IconButton variant="ghost" size="1" color="gray" disabled={repositoryInvalid} aria-label="Reset configuration"><RotateCcw size={15} /></IconButton></Dialog.Trigger></Tooltip>
          <Dialog.Content maxWidth="430px">
            <Dialog.Title>Reset configuration?</Dialog.Title>
            <Dialog.Description size="2">Restore the starting settings for this client, including its features and seed choices. Other workspaces stay as they are.</Dialog.Description>
            <div className={styles.actions}><Dialog.Close><Button variant="soft" color="gray">Cancel</Button></Dialog.Close>
              <Dialog.Close><Button onClick={() => { props.reset(); close(); }}>Reset configuration</Button></Dialog.Close></div>
          </Dialog.Content>
        </Dialog.Root>
      </header>
      <div className={styles.scroller}>
        {props.repositoryScopeControl}
        <fieldset ref={controls} disabled={repositoryInvalid} className={styles.body}>
          <div className={styles.quick}>
            <button aria-label="Project" aria-expanded={panel?.kind === "project"} onClick={(event) => select({ kind: "project" }, event.currentTarget)}><Entity kind="project" size={23} />Project</button>
            <button aria-expanded={panel?.kind === "tests"} onClick={(event) => select({ kind: "tests" }, event.currentTarget)}><Entity kind="tests" size={23} />Tests</button>
          </div>
          <ConfigurationUnitSwitcher kind="feature" names={props.featureNames} active={featureName} onChange={props.selectFeatureName} disabled={!props.valid} />
          {props.selectionNotice && <p role="status">{props.selectionNotice} <button type="button" onClick={props.clearSelectionNotice}>Dismiss</button></p>}
          {!props.valid && <button className={layout["configuration-error"]} onClick={() => setStack([{ kind: "project" }])}>Open project settings to fix this configuration.</button>}
          <h2><Entity kind="extension" size={23} />Extensions
            <HelpButton label="About extensions" heading="Extensions">An extension adds a capability. Use its gear to preview the changes, or flip the switch to apply them right away. Required extensions turn on together.</HelpButton>
            <small>{active.size} of {extensions.length} on</small></h2>
          {extensions.map(([id, field]) => {
            const enabled = active.has(id);
            const selected = panel?.kind === "module" && panel.id === field.module;
            const affected = props.project.references;
            const missing = architectureRequirementIds(field.requires).filter((key) =>
              affected.some((item) => item.extensionRecord.some((entry) => entry.id === key && !entry.enabled)));
            const dependents = extensions.filter(([, other]) => architectureRequirementIds(other.requires).includes(id))
              .filter(([key]) => affected.some((item) => item.extensionRecord.some((entry) => entry.id === key && entry.enabled)));
            const scope = field.scope === "repository" ? "the whole application" : id === "ports-and-adapters" ? featureName : "all features";
            const impact = enabled && dependents.length ? " Also disables " + dependents.map(([, other]) => other.label).join(", ") + "."
              : !enabled && missing.length ? " Also enables " + missing.map((key) => catalog.extensions[key].label).join(", ") + "." : "";
            const action = (enabled ? "Disable " : "Enable ") + field.label + " for " + scope + "." + impact;
            const hint = getChoiceGuide(id) ?? field.description;
            return <div key={id} className={styles.extension} data-active={selected}>
              <Tooltip content={hint} side="right"><button aria-expanded={selected} onClick={(event) => select(destination(id), event.currentTarget)}>
                <Entity kind={id} />{field.label}</button></Tooltip>
              <Tooltip content={"Configure " + field.label}><button data-setting={id} aria-expanded={selected} aria-label={"Configure " + field.label}
                onClick={(event) => select(destination(id), event.currentTarget)}><Settings size={15} /></button></Tooltip>
              <Tooltip content={action}>
                <span className={styles.toggle}><Toggle label={field.label} description={action} checked={enabled} onChange={(checked) => {
                  props.updateExtension(id, checked, id === "ports-and-adapters" ? featureName.trim() : undefined);
                  if (!checked && panel && panel.kind !== "module" && panel.kind !== "group") close();
                }} /></span>
              </Tooltip>
            </div>;
          })}
          <h2><Entity kind="decision" size={23} />Decisions
            <Tooltip content="Decisions choose how each capability works. Counts show the choices currently available."><CircleHelp size={14} tabIndex={0} /></Tooltip></h2>
          <div className={styles.categories}>{groups.map(([id, group]) => {
            const count = reference.decisionRecord.filter((entry) => entry.active && group.modules.includes(catalog.decisions[entry.id].module) && isArchitectureDecisionVisible(reference, entry.id)).length;
            return <button key={id} data-setting={id} className={styles.category} aria-label={group.label} aria-expanded={panel?.kind === "group" && panel.id === id}
              onClick={(event) => select({ kind: "group", id }, event.currentTarget)}><Entity kind={id} />{group.label}<small>{count}</small><ChevronRight size={15} /></button>;
          })}</div>
        </fieldset>
      </div>
    </div>
    {panel && stack.map((item, index) => <div key={`${target?.revision}:${index}:${JSON.stringify(item)}`} className={styles.layer} hidden={index !== stack.length - 1}>
      <SettingsPanel panel={item} props={props} close={close} back={index > 0 ? back : undefined} open={(next) => {
        if (document.activeElement instanceof HTMLElement) invokers.current[stack.length] = document.activeElement;
        const ancestor = stack.findIndex((entry) => JSON.stringify(entry) === JSON.stringify(next));
        if (ancestor === -1) setStack([...stack, next]);
        else {
          pendingFocus.current = invokers.current[ancestor + 1];
          setStack(stack.slice(0, ancestor + 1));
        }
      }} />
    </div>)}
  </div>;
}
