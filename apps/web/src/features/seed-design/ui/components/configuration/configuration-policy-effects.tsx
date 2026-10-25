import { ArrowRightIcon, LayersIcon } from "@radix-ui/react-icons";
import { Tabs } from "@radix-ui/themes";
import { resolveRuleApplications } from "@repoatlas/analyzer/architecture";
import { useEffect, useMemo, useRef } from "react";

import { SemanticMark } from "@web/shared/ui/architecture/architecture-visuals.js";
import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";

import { ConfigurationDecisionPreview } from "@web/features/seed-design/ui/components/configuration/configuration-decision-preview.js";
import type { ConfigurationProps } from "@web/features/seed-design/ui/components/configuration/configuration-panel.types.js";
import { ConfigurationPolicyEffectCard } from "@web/features/seed-design/ui/components/configuration/configuration-policy-effect-card.js";
import { ConfigurationRuleApplication } from "@web/features/seed-design/ui/components/configuration/configuration-rule-application.js";

import type { ResolvedPolicyEffect, RuleApplication, SeedProject } from "@repoatlas/analyzer/architecture";
import type { ReactElement } from "react";

import "@web/features/seed-design/ui/components/configuration/configuration-policy-effects.css";

interface PolicyEffectsProps extends Pick<ConfigurationProps, "onPolicySelectionChange" | "renderRuleReference"> {
  decisionId: string;
  owner: string;
  effects: readonly ResolvedPolicyEffect[];
  project: SeedProject;
}

export function ConfigurationPolicyEffects({ decisionId, owner, effects, project, onPolicySelectionChange, renderRuleReference }: PolicyEffectsProps): ReactElement {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  const definition = catalog.decisions[decisionId];
  const decision = project.references.flatMap((reference) => reference.decisionRecord).find((entry) => entry.id === decisionId && entry.owner === owner);
  const affectedModules = decision?.affectedModules ?? definition.affects;
  const checks = [...new Set(effects.flatMap((effect) => effect.checks.map((check) => check.rule)))];
  const applications = useMemo(() => resolveRuleApplications({ references: project.references }).applications, [project.references]);
  const linkedChecks = checks.map((rule) => {
    const relatedEffects = effects.filter((effect) => effect.checks.some((check) => check.rule === rule));
    return { rule, relatedEffects, applications: applications.filter((application) => application.ruleId === rule && application.owner === owner && relatedEffects.some((effect) => effect.definitionId === application.target.id)) };
  });
  const activeChecks = linkedChecks.filter((entry) => entry.applications.some((application) => application.applicability === "applicable"));
  const inactiveChecks = linkedChecks.filter((entry) => !entry.applications.length || entry.applications.some((application) => application.applicability !== "applicable"));
  const activeApplications = activeChecks.flatMap((entry) => entry.applications.filter((application) => application.applicability === "applicable"));
  const activeRules = new Set(activeApplications.filter((application) => application.kind === "rule").map((application) => application.ruleId)).size;
  const activeValidations = new Set(activeApplications.filter((application) => application.kind === "project-validation").map((application) => application.ruleId)).size;
  const renderCheck = (entry: typeof linkedChecks[number], entries: readonly RuleApplication[]): ReactElement => <li key={entry.rule} className="configuration-policy-check">
    {renderRuleReference ? renderRuleReference(entry.rule) : <><code>{entry.rule}</code><strong className="configuration-policy-requirement">{entry.applications[0]?.summary ?? "Requirement description unavailable"}</strong></>}
    {entries.length ? entries.map((application) => <ConfigurationRuleApplication key={application.id} application={application} />) : <p>No application for this scope · Not run. This reference does not establish activation.</p>}
    <details className="configuration-policy-disclosure"><summary>Linked effects, coverage & limits</summary><div className="configuration-policy-disclosure-body">{entry.relatedEffects.map((effect) => {
      const check = effect.checks.find((check) => check.rule === entry.rule)!;
      return <div key={effect.instanceId}><h4>{effect.label}</h4><dl><div><dt>Evidence</dt><dd>{check.evidence.replaceAll("-", " ")}</dd></div><div><dt>Limits</dt><dd>{check.limitations}</dd></div></dl></div>;
    })}</div></details>
  </li>;
  const category = Object.values(catalog.configurationCategories).find((entry) => entry.modules.includes(definition.module));

  return <section className="configuration-policy-page" aria-label={`Policy effects for ${definition.label}`}>
    <header className="configuration-policy-context">
      <p className="configuration-policy-breadcrumb">{category?.label ?? catalog.modules[definition.module]?.label}<ArrowRightIcon aria-hidden="true" />Policy effects</p>
      <div className="configuration-policy-choice">
        <h3 ref={heading} tabIndex={-1}>{definition.label}</h3>
        <ul className="configuration-policy-options" aria-label="Available choices">{Object.entries(definition.options).map(([value, option]) => {
          const selected = value === decision?.value;
          return <li key={value} className="configuration-policy-option" aria-current={selected ? "true" : undefined}>
            <SemanticMark identity={option.identity ?? definition.identity} />
            <span className="configuration-policy-option-dot" aria-hidden="true" />
            {selected ? <strong>{option.label}</strong> : <span>{option.label}</span>}
          </li>;
        })}</ul>
      </div>
      <dl className="configuration-policy-context-list">
        <div><dt>Applies to</dt><dd>{definition.scope === "repository" ? "Whole repository" : `Feature: ${owner}`}</dd></div>
        <div><dt>Affects</dt><dd>{affectedModules.map((moduleId) => <span key={moduleId} className="configuration-policy-module"><SemanticMark identity={catalog.modules[moduleId].identity} />{catalog.modules[moduleId].label}</span>)}</dd></div>
      </dl>
    </header>
    <Tabs.Root defaultValue="effects" className="configuration-policy-tabs">
      <Tabs.List aria-label="Decision policy details">
        <Tabs.Trigger value="effects">Policy effects <span className="configuration-policy-count">{effects.length}</span></Tabs.Trigger>
        <Tabs.Trigger value="checks">Linked checks <span className="configuration-policy-count">{activeRules}</span></Tabs.Trigger>
        <Tabs.Trigger value="preview">Preview change</Tabs.Trigger>
      </Tabs.List>
      <Tabs.Content value="effects" className="configuration-policy-tab">
        <p className="configuration-policy-intro">{effects.length ? "How this choice shapes the architecture." : "No policy effects are declared for this decision. Preview changes to configuration and structure in Preview change."}</p>
        <div className="configuration-policy-cards">{effects.map((effect) => <ConfigurationPolicyEffectCard key={effect.instanceId} effect={effect} decisionId={decisionId}>
          {effect.projection.support === "spatial" && onPolicySelectionChange && <button className="configuration-policy-show" type="button" aria-label={`Show ${effect.label} in structure`} onClick={() => onPolicySelectionChange({ effectId: effect.definitionId, owner: effect.owner })}><LayersIcon aria-hidden="true" />Show in structure<ArrowRightIcon aria-hidden="true" /></button>}
        </ConfigurationPolicyEffectCard>)}</div>
      </Tabs.Content>
      <Tabs.Content value="checks" className="configuration-policy-tab">
        <p className="configuration-policy-intro">{activeRules} active requirements · {activeApplications.filter((application) => application.kind === "rule").length} applications · {activeValidations} project validations. Counts include applicable requirements, independently of execution controls.</p>
        <p className="configuration-policy-results-note">Coverage reference · checks not run · no pass result</p>
        {checks.length === 0 && <p>No linked checks are declared for this decision.</p>}
        <section aria-label="Applied requirements">
          {activeChecks.length ? <ul className="configuration-policy-checks">{activeChecks.map((entry) => renderCheck(entry, entry.applications.filter((application) => application.applicability === "applicable")))}</ul> : <p>No active requirements for this decision in this scope.</p>}
        </section>
        {inactiveChecks.length > 0 && <details className="configuration-policy-disclosure"><summary>Inactive or unresolved references ({inactiveChecks.length})</summary>
          <p>References describe potential coverage. They are not active requirements or successful checks.</p>
          <ul className="configuration-policy-checks">{inactiveChecks.map((entry) => renderCheck(entry, entry.applications.filter((application) => application.applicability !== "applicable")))}</ul>
        </details>}
      </Tabs.Content>
      <Tabs.Content value="preview" className="configuration-policy-tab"><ConfigurationDecisionPreview decisionId={decisionId} owner={owner} project={project} renderRuleReference={renderRuleReference} /></Tabs.Content>
    </Tabs.Root>
  </section>;
}
