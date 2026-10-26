import { ArrowRightIcon, LayersIcon } from "@radix-ui/react-icons";
import { Tabs } from "@radix-ui/themes";
import { useEffect, useMemo, useRef, useState } from "react";

import { SemanticMark } from "@web/shared/ui/architecture/architecture-visuals.js";
import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";

import { ConfigurationChoiceImpact } from "@web/features/seed-design/ui/components/configuration/configuration-choice-impact.js";
import type { ConfigurationProps } from "@web/features/seed-design/ui/components/configuration/configuration-panel.types.js";
import { ConfigurationPolicyChecks } from "@web/features/seed-design/ui/components/configuration/configuration-policy-checks.js";
import { ConfigurationPolicyEffectCard } from "@web/features/seed-design/ui/components/configuration/configuration-policy-effect-card.js";
import { usePolicyCheckFeedback } from "@web/features/seed-design/ui/hooks/ui-state/use-policy-check-feedback.js";
import { policyCheckRows } from "@web/features/seed-design/ui/model/policy-check-presentation.js";
import { policySelectionChange } from "@web/features/seed-design/ui/model/policy-selection-change.js";

import type { ResolvedPolicyEffect, SeedProject } from "@repoatlas/analyzer/architecture";
import type { ReactElement } from "react";

import "@web/features/seed-design/ui/components/configuration/configuration-policy-effects.css";

interface PolicyEffectsProps extends Pick<ConfigurationProps, "onPolicySelectionChange" | "renderRuleReference"> {
  decisionId: string;
  owner: string;
  effects: readonly ResolvedPolicyEffect[];
  project: SeedProject;
  previousProject?: SeedProject;
}

export function ConfigurationPolicyEffects({ decisionId, owner, effects, project, previousProject, onPolicySelectionChange, renderRuleReference }: PolicyEffectsProps): ReactElement {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  const definition = catalog.decisions[decisionId];
  const [tab, setTab] = useState("effects");
  const decision = project.references.flatMap((reference) => reference.decisionRecord).find((entry) => entry.id === decisionId && entry.owner === owner);
  const change = useMemo(() => policySelectionChange(project, previousProject, decisionId, owner), [project, previousProject, decisionId, owner]);
  const [lastChange, setLastChange] = useState(change);
  if (lastChange !== change) {
    setLastChange(change);
    if (change.comparison) setTab("checks");
  }
  const affectedModules = decision?.affectedModules ?? definition.affects;
  const rows = policyCheckRows(change.applications, change.effects, change.comparison);
  const activeRows = rows.filter((row) => row.state === "active");
  const flashes = usePolicyCheckFeedback(project, rows);
  const category = Object.values(catalog.configurationCategories).find((entry) => entry.modules.includes(definition.module));

  return <section className="configuration-policy-page" aria-label={`Policy effects for ${definition.label}`}>
    <header className="configuration-policy-context">
      <p className="configuration-policy-breadcrumb">{category?.label ?? catalog.modules[definition.module]?.label}<ArrowRightIcon aria-hidden="true" />Policy effects</p>
      <h3 ref={heading} tabIndex={-1}>{definition.label}</h3>
      <p className="configuration-policy-current-choice">{decision && <SemanticMark identity={definition.options[decision.value]?.identity ?? definition.identity} />}{decision ? definition.options[decision.value]?.label : "Not active"}</p>
      <dl className="configuration-policy-context-list">
        <div><dt>Applies to</dt><dd>{definition.scope === "repository" ? "Whole repository" : `Feature: ${owner}`}</dd></div>
        <div><dt>Affects</dt><dd>{affectedModules.map((moduleId) => <span key={moduleId} className="configuration-policy-module"><SemanticMark identity={catalog.modules[moduleId].identity} />{catalog.modules[moduleId].label}</span>)}</dd></div>
      </dl>
    </header>
    <Tabs.Root value={tab} onValueChange={setTab} className="configuration-policy-tabs">
      <Tabs.List aria-label="Decision policy details">
        <Tabs.Trigger value="effects">Policy effects <span className="configuration-policy-count">{effects.length}</span></Tabs.Trigger>
        <Tabs.Trigger value="checks">Linked checks <span className="configuration-policy-count">{activeRows.length}</span></Tabs.Trigger>
      </Tabs.List>
      <Tabs.Content value="effects" className="configuration-policy-tab">
        <p className="configuration-policy-intro">{effects.length ? "How this choice shapes the architecture." : "No policy effects are declared for this decision."}</p>
        <div className="configuration-policy-cards">{effects.map((effect) => <ConfigurationPolicyEffectCard key={effect.instanceId} effect={effect} decisionId={decisionId}>
          {effect.projection.support === "spatial" && onPolicySelectionChange && <button className="configuration-policy-show" type="button" aria-label={`Show ${effect.label} in structure`} onClick={() => onPolicySelectionChange({ effectId: effect.definitionId, owner: effect.owner })}><LayersIcon aria-hidden="true" />Show in structure<ArrowRightIcon aria-hidden="true" /></button>}
        </ConfigurationPolicyEffectCard>)}</div>
      </Tabs.Content>
      <Tabs.Content value="checks" className="configuration-policy-tab">
        <ConfigurationPolicyChecks applications={change.applications} effects={change.effects} comparison={change.comparison} owner={owner} flashes={flashes} renderRuleReference={renderRuleReference} />
        {change.configurationOnly && <p className="configuration-policy-intro">Configuration changed without changing requirements.</p>}
        {change.details && <ConfigurationChoiceImpact comparison={change.details} />}
      </Tabs.Content>
    </Tabs.Root>
  </section>;
}
