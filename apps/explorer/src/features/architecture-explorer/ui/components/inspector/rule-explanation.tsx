import { ArrowTopRightIcon } from "@radix-ui/react-icons";
import { IconButton, Tooltip } from "@radix-ui/themes";

import { catalog } from "@explorer/shared/ui/architecture/model/catalog-presentation.js";
import { PolicyEffectDetails } from "@explorer/shared/ui/components/architecture/policy-effect-details.js";
import { Entity } from "@explorer/shared/ui/components/entity.js";

import { ControlStatusButton } from "@explorer/features/architecture-explorer/ui/components/inspector/control-status-button.js";
import { cx } from "@explorer/features/architecture-explorer/ui/components/styles.js";

import type { RenderRuleReference } from "@explorer/shared/ui/rule-reference.types.js";
import type { ArchitectureControlExplanation, ControlCoverage } from "@monoatlas/analyzer/architecture";
import type { ReactElement } from "react";

interface RuleExplanationProps {
  explanation: ArchitectureControlExplanation;
  rule: ControlCoverage["rules"][number];
  renderRuleReference: RenderRuleReference;
  onShowEffect: (effectId: string, owner: string) => void;
  onConfigureDecision?: (decisionId: string, owner: string) => void;
}

const locationRequirements = {
  required: "Required location",
  optional: "Optional location",
  forbidden: "Location excluded by this policy",
  mixed: "Location requirements vary within this folder",
  unknown: "Location requirement is unknown",
  "out-of-scope": null,
};

export function RuleExplanation({ explanation, rule, renderRuleReference, onShowEffect, onConfigureDecision }: RuleExplanationProps): ReactElement {
  return <div className={cx("node-tab-content rule-inspector-content")} data-testid="rule-inspector-content" aria-label={`Why ${rule.ruleId} applies`}>
    <div className={cx("rule-inspector-heading")}>{renderRuleReference(rule.ruleId)}<ControlStatusButton rule={rule} /></div>
    <p className={cx("inspector-intro")}>These settings determine what the rule checks at this location.</p>
    {explanation.effects.map(({ effect, evaluation, relation, context }) => <section className={cx("rule-effect-card")} key={effect.instanceId}>
      <div className={cx("rule-effect-heading")}><h3><Entity kind="target" size={22} /> {effect.label}</h3>
        <Tooltip content={effect.projection.support === "spatial" ? `Show ${effect.label} in structure` : `Spatial explanation is unsupported. ${effect.projection.reason}`} maxWidth="320px">
          <span className={cx("rule-inspection-trigger")} data-testid="rule-inspection-trigger" tabIndex={effect.projection.support === "spatial" ? undefined : 0}>
            <IconButton type="button" size="1" variant="soft" disabled={effect.projection.support !== "spatial"} aria-label={`Show ${effect.label} in structure`} onClick={() => onShowEffect(effect.instanceId, effect.owner)}><ArrowTopRightIcon /></IconButton>
          </span>
        </Tooltip>
      </div>
      <div className={cx("rule-effect-assessment")}><span className={cx(`policy-status-label status-${evaluation.permission}`)}>{evaluation.permission === "out-of-scope" ? "Out of scope" : evaluation.permission}</span>{locationRequirements[evaluation.presence] && <span className={cx("rule-effect-presence")}>{locationRequirements[evaluation.presence]}</span>}</div>
      <p className={cx("effect-relation")}>{relation === "descendant-summary" ? "This folder summarizes requirements for its contents. Individual files can differ." : "Applies here · " + relation.replaceAll("-", " ")}</p>
      <p className={cx("rule-effect-reason")}>{evaluation.reason}</p>
      {evaluation.conditions.length > 0 && <div className={cx("rule-effect-conditions")}><h4>Conditions at this location</h4><ul>{evaluation.conditions.map((condition) => <li key={condition.id}>{condition.description}</li>)}</ul></div>}
      <div className={cx("policy-effect-actions")}>
        {[...new Map(effect.origins.flatMap((origin) => origin.decision ? [[`${origin.decision.owner}:${origin.decision.id}`, origin.decision] as const] : [])).values()].map((decision) => <button type="button" key={`${decision.owner}:${decision.id}`} disabled={!onConfigureDecision} onClick={() => onConfigureDecision?.(decision.id, decision.owner)}><Entity kind="decision" size={20} /> Configure {catalog.decisions[decision.id]?.label ?? decision.id}</button>)}
      </div>
      <details className={cx("rule-effect-contract")}><summary>Policy details and decision sources</summary><PolicyEffectDetails effect={effect} compact renderRuleReference={renderRuleReference} /></details>
      {context.inputs.length > 0 && <details className={cx("rule-effect-contract")}><summary>Code context used by this control</summary><dl className={cx("rule-context-inputs")}>{context.inputs.map((input) => <div key={input.parameter}><dt>{input.parameter}</dt><dd>{input.status === "resolved" ? JSON.stringify(input.value) : "Further code context required"}</dd></div>)}</dl></details>}
    </section>)}
    <p className={cx("field-hint rule-inspector-note")}>These are architecture constraints. The status icon shows whether the check has actually run.</p>
  </div>;
}
