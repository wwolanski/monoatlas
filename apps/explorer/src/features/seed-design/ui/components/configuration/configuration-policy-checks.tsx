import { CheckboxIcon, CrossCircledIcon, QuestionMarkCircledIcon } from "@radix-ui/react-icons";

import { CHANGE_HIGHLIGHT_DURATION_MS } from "@explorer/shared/ui/change-highlight.js";

import styles from "@explorer/features/seed-design/ui/components/configuration/configuration-policy-effects.module.css";
import { ConfigurationRuleApplication } from "@explorer/features/seed-design/ui/components/configuration/configuration-rule-application.js";
import { policyCheckRows } from "@explorer/features/seed-design/ui/model/policy-check-presentation.js";

import type { RenderRuleReference } from "@explorer/shared/ui/rule-reference.types.js";
import type { ArchitectureDecisionPreview, ResolvedPolicyEffect, RuleApplication } from "@monoatlas/analyzer/architecture";
import type { CSSProperties, ReactElement } from "react";

export function ConfigurationPolicyChecks({ applications, effects, comparison, owner, flashes, renderRuleReference }: {
  applications: readonly RuleApplication[]; effects: readonly ResolvedPolicyEffect[]; comparison: Pick<ArchitectureDecisionPreview, "candidateModel"> | null;
  owner: string; flashes?: ReadonlyMap<string, number>; renderRuleReference?: RenderRuleReference;
}): ReactElement {
  const rows = policyCheckRows(applications, effects, comparison);
  const active = rows.filter((row) => row.state === "active").length;
  const inactive = rows.filter((row) => row.state === "inactive").length;
  return <section aria-label="Linked requirements">
    <p className={`${styles["configuration-policy-intro"]}`}>{rows.length ? <>{active} required{inactive > 0 ? ` · ${inactive} not required` : ""}<span className={`${styles["configuration-policy-results-note"]}`}>A requirement describes what to check. No code has been analyzed.</span></> : "No linked checks are declared for this decision."}</p>
    <ul className={`${styles["configuration-policy-checks"]}`} style={{ "--change-highlight-duration": `${CHANGE_HIGHLIGHT_DURATION_MS}ms` } as CSSProperties}>{rows.map((row) => {
      const application = row.applications.find(({ after }) => after)?.after ?? row.applications[0].before!;
      const flash = flashes?.get(`${row.owner}:${row.rule}`);
      return <li data-testid="configuration-policy-check" key={`${row.owner}:${row.rule}`} className={`${styles["configuration-policy-check"]}`} data-state={row.state} data-rule-id={row.rule}>
        {flash !== undefined && <span data-testid="configuration-check-highlight" key={flash} className={styles["configuration-check-highlight"]} aria-hidden="true" />}
        <div className={`${styles["configuration-check-heading"]}`}>
          <span className={`${styles["configuration-check-state"]}`} role="img" aria-label={row.state === "active" ? "Required" : row.state === "inactive" ? "Not required" : row.state === "disabled" ? "Disabled in configuration" : "Needs configuration"}>
            {row.state === "active" ? <CheckboxIcon aria-hidden="true" /> : row.state === "unknown" ? <QuestionMarkCircledIcon aria-hidden="true" /> : <CrossCircledIcon aria-hidden="true" />}
          </span>
          {renderRuleReference ? renderRuleReference(row.rule, { layout: "default", muted: row.state === "inactive" || row.state === "disabled" }) : <div><code>{row.rule}</code><strong className={`${styles["configuration-policy-requirement"]}`}>{application.summary}</strong></div>}
        </div>
        {row.owner !== owner && <p className={`${styles["configuration-check-owner"]}`}>{row.owner === "repository" ? "Whole repository" : `Feature: ${row.owner}`}</p>}
        {application.kind === "project-validation" && <p className={`${styles["configuration-check-owner"]}`}>Project validation</p>}
        {row.applications.map(({ before, after }) => <ConfigurationRuleApplication key={(after ?? before!).id} application={after ?? { ...before!, applicability: "out-of-scope" }} before={before} comparing={comparison !== null} />)}
        <details className={`${styles["configuration-policy-disclosure"]} ${styles["configuration-check-explanation"]}`}><summary>What this check covers</summary>
          <div className={`${styles["configuration-policy-disclosure-body"]}`}>{row.effects.map((effect) => {
            const check = effect.checks.find(({ rule }) => rule === row.rule)!;
            return <p key={effect.instanceId}>{check.limitations}</p>;
          })}</div>
        </details>
      </li>;
    })}</ul>
  </section>;
}
