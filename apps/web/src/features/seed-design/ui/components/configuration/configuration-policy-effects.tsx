import { ArrowRightIcon, LayersIcon } from "@radix-ui/react-icons";
import { Tabs } from "@radix-ui/themes";
import { previewArchitectureDecision, resolveRuleApplications } from "@repoatlas/analyzer/architecture";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { SemanticMark } from "@web/shared/ui/architecture/architecture-visuals.js";
import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";

import { ConfigurationChoiceImpact } from "@web/features/seed-design/ui/components/configuration/configuration-choice-impact.js";
import type { ConfigurationProps } from "@web/features/seed-design/ui/components/configuration/configuration-panel.types.js";
import { ConfigurationPolicyChecks } from "@web/features/seed-design/ui/components/configuration/configuration-policy-checks.js";
import { ConfigurationPolicyEffectCard } from "@web/features/seed-design/ui/components/configuration/configuration-policy-effect-card.js";
import { policyCheckRows } from "@web/features/seed-design/ui/model/policy-check-presentation.js";

import type { ResolvedPolicyEffect, SeedProject } from "@repoatlas/analyzer/architecture";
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
  const choiceGroup = useId();
  const [selection, setSelection] = useState<string | null>(null);
  const [tab, setTab] = useState("effects");
  const decision = project.references.flatMap((reference) => reference.decisionRecord).find((entry) => entry.id === decisionId && entry.owner === owner);
  const choice = selection ?? decision?.value;
  const comparing = choice !== undefined && choice !== decision?.value;
  const preview = useMemo(() => selection && selection !== decision?.value ? previewArchitectureDecision({ architecture: project.architecture, paths: project.design.paths,
    decision: decisionId, value: selection, featureName: definition.scope === "feature" ? owner : undefined, featureNames: project.design.featureNames }) : null,
  [selection, decision?.value, project, decisionId, definition.scope, owner]);
  const candidateEffects = preview?.candidateModel?.effects.filter((effect) => effect.owner === owner && effect.origins.some((origin) => origin.decision.id === decisionId));
  const visibleEffects = candidateEffects ?? effects;
  const linkedEffects = [...new Map([...effects, ...visibleEffects].map((effect) => [effect.instanceId, effect])).values()];
  const affectedModules = decision?.affectedModules ?? definition.affects;
  const applications = useMemo(() => resolveRuleApplications({ references: project.references }).applications, [project.references]);
  const activeRules = preview && !preview.candidateModel ? 0 : policyCheckRows(applications, linkedEffects, preview).filter((row) => row.state === "active").length;
  const category = Object.values(catalog.configurationCategories).find((entry) => entry.modules.includes(definition.module));

  return <section className="configuration-policy-page" aria-label={`Policy effects for ${definition.label}`}>
    <header className="configuration-policy-context">
      <p className="configuration-policy-breadcrumb">{category?.label ?? catalog.modules[definition.module]?.label}<ArrowRightIcon aria-hidden="true" />Policy effects</p>
      <div className="configuration-policy-choice">
        <h3 ref={heading} tabIndex={-1}>{definition.label}</h3>
        <ul className="configuration-policy-options" aria-label="Available choices">{Object.entries(definition.options).map(([value, option]) => {
          const selected = value === choice;
          return <li key={value} aria-current={value === decision?.value ? "true" : undefined} className="configuration-policy-option" data-selected={selected}>
            <label>
            <SemanticMark identity={option.identity ?? definition.identity} />
            <input type="radio" name={choiceGroup} aria-label={option.label} checked={selected} onChange={() => { setSelection(value); setTab("checks"); }} />
            <span>{option.label}{value === decision?.value && <small>Current</small>}</span>
            </label>
          </li>;
        })}</ul>
        <p className="configuration-policy-choice-hint">Select a choice to compare its requirements.</p>
      </div>
      <dl className="configuration-policy-context-list">
        <div><dt>Applies to</dt><dd>{definition.scope === "repository" ? "Whole repository" : `Feature: ${owner}`}</dd></div>
        <div><dt>Affects</dt><dd>{affectedModules.map((moduleId) => <span key={moduleId} className="configuration-policy-module"><SemanticMark identity={catalog.modules[moduleId].identity} />{catalog.modules[moduleId].label}</span>)}</dd></div>
      </dl>
    </header>
    {preview && <div className="configuration-choice-notice" role="status">
      <div><strong>Preview</strong><span>Configuration unchanged</span></div>
      <button type="button" onClick={() => setSelection(null)}>Back to current</button>
      {preview.conflicts.length > 0 ? <ul aria-label="Related choices needed">{preview.conflicts.map((conflict, index) => <li key={index}>{conflict.decision && catalog.decisions[conflict.decision] ? <>{catalog.decisions[conflict.decision].label}: choose {conflict.choices?.map((choice) => catalog.decisions[conflict.decision!]?.options[choice]?.label ?? choice).join(" or ") || "a compatible option"}.</> : conflict.message}</li>)}</ul>
        : preview.outcome === "config-only" ? <p>This changes configuration without changing requirements.</p> : null}
    </div>}
    <Tabs.Root value={tab} onValueChange={setTab} className="configuration-policy-tabs">
      <Tabs.List aria-label="Decision policy details">
        <Tabs.Trigger value="effects">Policy effects <span className="configuration-policy-count">{visibleEffects.length}</span></Tabs.Trigger>
        <Tabs.Trigger value="checks">Linked checks <span className="configuration-policy-count">{activeRules}</span></Tabs.Trigger>
      </Tabs.List>
      <Tabs.Content value="effects" className="configuration-policy-tab">
        <p className="configuration-policy-intro">{visibleEffects.length ? "How this choice shapes the architecture." : "No policy effects are declared for this decision."}</p>
        <div className="configuration-policy-cards">{visibleEffects.map((effect) => <ConfigurationPolicyEffectCard key={effect.instanceId} effect={effect} decisionId={decisionId}>
          {!comparing && effect.projection.support === "spatial" && onPolicySelectionChange && <button className="configuration-policy-show" type="button" aria-label={`Show ${effect.label} in structure`} onClick={() => onPolicySelectionChange({ effectId: effect.definitionId, owner: effect.owner })}><LayersIcon aria-hidden="true" />Show in structure<ArrowRightIcon aria-hidden="true" /></button>}
        </ConfigurationPolicyEffectCard>)}</div>
      </Tabs.Content>
      <Tabs.Content value="checks" className="configuration-policy-tab">
        <ConfigurationPolicyChecks applications={applications} effects={linkedEffects} preview={preview} owner={owner} renderRuleReference={renderRuleReference} />
        {preview && <ConfigurationChoiceImpact preview={preview} />}
      </Tabs.Content>
    </Tabs.Root>
  </section>;
}
