import { IconButton, TextField, Tooltip } from "@radix-ui/themes";
import { Search } from "lucide-react";
import { useState, type ReactElement, type ReactNode } from "react";

import { byCode } from "@explorer/shared/ui/architecture/model/rule-catalog.js";

import { ControlStatusButton } from "@explorer/features/architecture-explorer/ui/components/inspector/control-status-button.js";
import { cx } from "@explorer/features/architecture-explorer/ui/components/styles.js";

import type { RenderRuleReference } from "@explorer/shared/ui/rule-reference.types.js";
import type { ControlCoverage } from "@monoatlas/analyzer/architecture";

interface NodeChecksProps { emptyNavigation?: ReactNode; explanationFor: (ruleId: string) => string | null; onInspectRule: (ruleId: string) => void; coverage: ControlCoverage; renderRuleReference: RenderRuleReference; }

export function NodeChecks({ emptyNavigation, coverage, renderRuleReference, explanationFor, onInspectRule }: NodeChecksProps): ReactElement {
  const { rules, reviews } = coverage;
  const [query, setQuery] = useState("");
  const searchable = rules.length > 10;
  const filtered = searchable ? rules.filter(({ ruleId }) => (ruleId + " " + byCode.get(ruleId)?.summary).toLowerCase().includes(query.trim().toLowerCase())) : rules;
  return <div className={cx("node-tab-content")}>
    <section aria-label="Automated checks">
      <h3 className={cx("inspector-subheading")}>Rules for this location <span>{rules.length}</span></h3>
      <p className={cx("inspector-intro")}>Select a rule for guidance. Use the magnifying glass to see why it applies here. The status icon tells you whether a check has run.</p>
      {searchable && <TextField.Root size="1" type="search" aria-label="Filter checks by rule ID" placeholder="Filter by topic or rule ID…" value={query} onChange={(event) => setQuery(event.target.value)}>
        <TextField.Slot><Search size={12} aria-hidden="true" /></TextField.Slot>
      </TextField.Root>}
      {filtered.length ? <ul className={cx("node-rule-list")}>{filtered.map((rule) => {
        const unavailable = explanationFor(rule.ruleId);
        const available = unavailable === null;
        return <li key={rule.ruleId}>
        <div className={cx("node-rule-row")} data-testid="node-rule-row">{renderRuleReference(rule.ruleId)}<span className={cx("node-rule-actions")}><ControlStatusButton rule={rule} />
          <Tooltip side="left" maxWidth="320px" content={available ? `Why ${rule.ruleId} applies at this location. Open Rule inspector.` : unavailable}>
            <span className={cx("rule-inspection-trigger")} data-testid="rule-inspection-trigger" tabIndex={available ? undefined : 0}>
              <IconButton type="button" size="1" variant="ghost" color={available ? "violet" : "gray"} className={cx("rule-inspection-button")} disabled={!available} aria-label={`Why ${rule.ruleId} applies`} onClick={() => onInspectRule(rule.ruleId)}><Search size={16} aria-hidden="true" /></IconButton>
            </span>
          </Tooltip>
        </span></div>
      </li>;
      })}</ul> : <p className={cx("inspector-empty")}>{rules.length ? "No rule IDs match this filter." : "No automated checks are declared for this location."}</p>}
    </section>
    {!rules.length && emptyNavigation}
    {reviews.length > 0 && <section className={cx("node-review-section")} aria-label="Human review">
      <h3 className={cx("inspector-subheading")}>Human review <span>{reviews.length}</span></h3>
      {reviews.map((review) => <details className={cx("inspector-disclosure")} key={review.id}><summary><span>{review.label}</span> · Needs review</summary><p>{review.description}</p></details>)}
    </section>}
  </div>;
}
