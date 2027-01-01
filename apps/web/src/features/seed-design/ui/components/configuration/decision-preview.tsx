import { getChoiceGuide, getChoiceOptionGuide, isArchitectureDecisionVisible } from "@monoatlas/analyzer/architecture";
import { Button } from "@radix-ui/themes";
import { ArrowRight, Check, ChevronRight, CircleAlert, Power } from "lucide-react";
import { useMemo, useState, type ReactElement } from "react";

import { architectureRequirementIds } from "@web/shared/lib/architecture-requirements.js";
import { catalog, decisions, extensions } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { Badge } from "@web/shared/ui/components/badge.js";
import { Entity } from "@web/shared/ui/components/entity.js";

import type { ConfigurationProps } from "@web/features/seed-design/ui/components/configuration/configuration-panel.types.js";
import { Impact } from "@web/features/seed-design/ui/components/configuration/impact.js";
import styles from "@web/features/seed-design/ui/components/configuration/learn.module.css";

type GuideProps = ConfigurationProps & { id: string; open: (id: string) => void };

function proposal(preview: ConfigurationProps["preview"], command: Parameters<NonNullable<ConfigurationProps["preview"]>>[0]) {
  try { return { project: preview?.(command).project }; }
  catch (error) { return { error: error instanceof Error ? error.message : "The settings are incompatible." }; }
}

export function ExtensionGuide({ reference, id, preview, featureName, updateExtension, project, renderRuleReference, open }: GuideProps): ReactElement {
  const definition = catalog.extensions[id];
  const enabled = reference.extensionRecord.some((entry) => entry.id === id && entry.enabled);
  const owner = id === "ports-and-adapters" ? featureName.trim() : undefined;
  const next = useMemo(() => proposal(preview, { type: "extension", id, enabled: !enabled, owner }), [preview, id, enabled, owner]);
  const needs = architectureRequirementIds(definition.requires);
  const related = extensions.filter(([key, other]) => needs.includes(key) || architectureRequirementIds(other.requires).includes(id));
  const candidate = next.project?.references.find((item) => item.nodes.some((node) => node.role === "feature" && node.owner === featureName));
  const owned = decisions.filter(([key, field]) => field.module === definition.module && (!candidate ||
    candidate.decisionRecord.some((entry) => entry.id === key && entry.active) && isArchitectureDecisionVisible(candidate, key)));
  const action = enabled ? "Disable" : "Enable";
  const transport = reference.decisionRecord.find((entry) => entry.id === "http-client" && entry.active);
  return <section className={styles.extensionGuide}>
    <div><Badge variant="dot" tone={enabled ? "emerald" : "slate"}>{enabled ? "Enabled" : "Disabled"}</Badge>
      <span>{owner ? "Only " + owner : definition.scope === "feature" ? "Switch affects all features" : "Whole application"}</span></div>
    <p className={styles.lead}>{getChoiceGuide(id) ?? definition.description}</p>
    {related.map(([key, field]) => {
      const count = project.references.filter((item) => item.extensionRecord.some((entry) => entry.id === key && entry.enabled)).length;
      const required = needs.includes(key);
      const hint = required ? count === project.references.length ? "Required · Already enabled" : "Required · Turns on with this extension"
        : count && enabled ? "Turns off if you disable " + definition.label : "Needs " + definition.label + " to work";
      return <button type="button" key={key} className={styles.relation} onClick={() => open(key)}>
        <Entity kind={key} /><span>{field.label}<small>{hint}</small></span><ChevronRight size={15} /></button>;
    })}
    {reference.flows.some(({ from, to }) => from === definition.module && to === "transport") &&
      <button type="button" className={styles.relation} onClick={() => open("transport")}>
        <Entity kind="transport" /><span>HTTP transport<small>{transport && getChoiceOptionGuide(transport.id, transport.value)}</small></span><ChevronRight size={15} /></button>}
    {!enabled && owned.length > 0 && <div className={styles.unlock}>
      <strong>Decisions this unlocks</strong>
      {owned.map(([key, field]) => <div key={key}><Entity kind={key} size={23} />{field.label}</div>)}
      {candidate && catalog.modules[definition.module].state?.subscriptionDecision &&
        <small>Choosing Zustand also lets you decide how screens subscribe to changes.</small>}
    </div>}
    {next.error && <p role="alert">{next.error}</p>}
    {next.project && <details className={styles.disclosure} key={String(enabled)}>
      <summary><Entity kind="effect" size={24} />If you {action.toLowerCase()} it<ChevronRight size={15} /></summary>
      <Impact before={project} after={next.project} renderRuleReference={renderRuleReference} />
    </details>}
    <Button size="2" variant={enabled ? "surface" : "solid"} color={enabled ? "gray" : "iris"} disabled={Boolean(next.error)}
      onClick={() => updateExtension(id, !enabled, owner)}><Power size={14} />{action} extension</Button>
  </section>;
}

export function DecisionPreview({ reference, id, preview, project, renderRuleReference, open, effects, updateDecision }: GuideProps & { effects: () => void }): ReactElement {
  const field = catalog.decisions[id];
  const record = reference.decisionRecord.find((entry) => entry.id === id);
  const [pending, setPending] = useState<string>();
  const selected = pending ?? record?.value;
  const dirty = selected && selected !== record?.value;
  const next = useMemo(() => dirty ? proposal(preview, { type: "decision", id, value: selected }) : null, [preview, id, dirty, selected]);
  const option = field.options[selected ?? ""];
  const requirements = Object.entries(option?.requiresDecisions ?? {});
  const dependents = reference.decisionRecord.flatMap((entry) => {
    if (!selected || !entry.active || entry.id === id) return [];
    const dependent = catalog.decisions[entry.id];
    const current = dependent.options[entry.value];
    const permitted = current?.requiresDecisions?.[id];
    if (!permitted || permitted.includes(selected)) return [];
    const alternatives = Object.values(dependent.options).filter((choice) =>
      !choice.requiresDecisions?.[id] || choice.requiresDecisions[id].includes(selected));
    return [{ key: entry.id, label: dependent.label, current: current.label, permitted, alternatives }];
  });
  const missing = architectureRequirementIds(field.requires).filter((key) => !reference.extensionRecord.some((entry) => entry.id === key && entry.enabled));
  const fixed = Object.keys(field.options).length === 1;
  return <section className={styles.decision}>
    <p className={styles.lead}>{getChoiceGuide(id) ?? field.description}</p>
    {missing.map((key) => <button type="button" key={key} className={styles.relation} onClick={() => open(key)}><Entity kind={key} />Requires {catalog.extensions[key].label}<ChevronRight size={15} /></button>)}
    {fixed && <div className={styles.fixed}><strong>Set by this architecture</strong>
      <p>{option?.label}</p><small>{selected && getChoiceOptionGuide(id, selected)}</small></div>}
    {!fixed && Object.entries(field.options).map(([key, item]) =>
      <button type="button" key={key} className={styles.choice} aria-pressed={key === selected} onClick={() => setPending(key === record?.value ? undefined : key)}>
        <span><strong>{item.label}</strong>{key === record?.value && <Badge variant="dot" tone="emerald">Current</Badge>}
          <small>{getChoiceOptionGuide(id, key) ?? item.description}</small></span>
        {selected === key && <Check size={16} />}</button>)}
    {requirements.map(([key, values]) => {
      const dependency = catalog.decisions[key];
      const current = reference.decisionRecord.find((entry) => entry.id === key);
      const valid = current?.active && values.includes(current.value);
      const adjusted = !valid && next?.project;
      return <button type="button" key={key} className={styles.relation} data-blocked={!valid && !adjusted} onClick={() => open(key)}>
        {valid ? <Check size={17} /> : adjusted ? <ArrowRight size={17} /> : <CircleAlert size={17} />}<span>{dependency.label}
          <small>{adjusted ? "Will switch to" : "Requires"} {values.map((value) => dependency.options[value].label).join(" or ")}</small></span><ChevronRight size={15} /></button>;
    })}
    {dependents.map(({ key, label, current, permitted, alternatives }) =>
      <button type="button" key={key} className={styles.relation} data-blocked={Boolean(next?.error)} onClick={() => open(key)}>
        <CircleAlert size={17} /><span>{label}
          <small>{current} requires {permitted.map((value) => field.options[value].label).join(" or ")}.</small>
          {next?.error && alternatives.length > 0 && <small>Choose {alternatives.map((item) => item.label).join(" or ")} first.</small>}
        </span><ChevronRight size={15} /></button>)}
    {next?.error && !dependents.length && <div role="alert" className={styles.warning}>
      <p>Change the related settings before applying this option.</p>
      <details><summary>Why is this blocked?</summary>{next.error}</details></div>}
    {next?.project && <><h3>What would change</h3><Impact before={project} after={next.project} renderRuleReference={renderRuleReference} /></>}
    {record?.active && <button type="button" className={styles.relation} onClick={effects}><Entity kind="effect" />Current policy &amp; linked checks<ArrowRight size={15} /></button>}
    {!fixed && <div className={styles.apply}><Button disabled={!dirty || Boolean(next?.error) || missing.length > 0} onClick={() => { if (selected) updateDecision(id, selected); setPending(undefined); }}>Apply decision</Button></div>}
  </section>;
}
