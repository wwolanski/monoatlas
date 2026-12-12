import { byCode } from "@explorer/shared/ui/architecture/model/rule-catalog.js";
import { Entity } from "@explorer/shared/ui/components/entity.js";

import { ControlStatusButton } from "@explorer/features/architecture-explorer/ui/components/inspector/control-status-button.js";
import { cx } from "@explorer/features/architecture-explorer/ui/components/styles.js";

import type { RenderRuleReference } from "@explorer/shared/ui/rule-reference.types.js";
import type { ControlCoverage, RepositoryModelInspection, RepositoryScope } from "@monoatlas/analyzer/architecture";
import type { ReactElement } from "react";

function scopeLabel(scope: RepositoryScope): string {
  switch (scope.kind) {
    case "business-unit": return `${scope.applicationId} / ${scope.unitId}`;
    case "application": return `Application · ${scope.applicationId}`;
    case "package": return `Package · ${scope.packageId}`;
    case "technical": return `Technical · ${scope.technicalId}`;
    case "repository": return "Repository";
  }
}

export function RepositoryRuleExplanation({ inspection, rule, renderRuleReference }: {
  inspection: RepositoryModelInspection;
  rule: ControlCoverage["rules"][number];
  renderRuleReference: RenderRuleReference;
}): ReactElement {
  const applications = inspection.ruleApplications.filter(({ ruleId }) => ruleId === rule.ruleId);
  return <div className={cx("node-tab-content rule-inspector-content")} data-testid="rule-inspector-content" aria-label={`Why ${rule.ruleId} applies`}>
    <div className={cx("rule-inspector-heading")}>{renderRuleReference(rule.ruleId)}<ControlStatusButton rule={rule} /></div>
    <p className={cx("inspector-intro")}>{byCode.get(rule.ruleId)?.reason}</p>
    {!applications.length && <section className={cx("rule-effect-card")}>
      <h3 className={cx("inspector-subheading")}><Entity kind="rule" size={24} />Declared boundary</h3>
      <dl className={cx("inspection-facts")}>
        <div><dt>Applies at</dt><dd><code>{inspection.node?.path ?? inspection.path}</code></dd></div>
        <div><dt>Scope</dt><dd>{scopeLabel(inspection.scope)}</dd></div>
        <div><dt>Source</dt><dd>{inspection.package ? "Package policy" : "Architecture declaration"}</dd></div>
        <div><dt>Configuration</dt><dd>{rule.configuration.enabled === null ? "Unknown" : rule.configuration.enabled ? "Enabled" : "Disabled"} · {rule.configuration.severity}</dd></div>
      </dl>
    </section>}
    {applications.map((application) => {
      const paths = application.target.paths.filter((path) => path === "." || inspection.path === path || inspection.path.startsWith(path + "/"));
      const scope = scopeLabel(application.repositoryScope);
      const sources = [...new Set(inspection.server?.effects.filter((effect) => effect.ruleId === rule.ruleId && scopeLabel(effect.scope) === scope).map((effect) => effect.activation === "module-layered" ? "Module-layered architecture" : effect.activation === "ports-and-adapters" ? "Ports and adapters" : effect.activation.replaceAll("-", " ")))];
      return <section className={cx("rule-effect-card")} key={application.id}>
        <h3 className={cx("inspector-subheading")}><Entity kind="target" size={24} />{scope}</h3>
        {application.importSource?.policies.map((policy) => <p key={policy.id} className={cx("ruleExplanation")}>{policy.description}</p>)}
        <dl className={cx("inspection-facts")}>
          {application.importSource && <div><dt>Source role</dt><dd>{application.importSource.sourceType.replaceAll("-", " ")}</dd></div>}
          <div><dt>Applies at</dt><dd>{!paths.length && "Related locations"}{paths.map((path) => <code key={path}>{path}</code>)}</dd></div>
          {sources.length > 0 && <div><dt>Activated by</dt><dd>{sources.join(", ")}</dd></div>}
          {application.applicability !== "applicable" && <div><dt>Applicability</dt><dd>{application.applicability}</dd></div>}
          <div><dt>Configuration</dt><dd>{application.controls.enabled ? "Enabled" : "Disabled"} · {application.controls.severity}</dd></div>
          {application.controls.exceptions.length > 0 && <div><dt>Exceptions</dt><dd>{application.controls.exceptions.map((pattern) => <code key={pattern}>{pattern}</code>)}</dd></div>}
        </dl>
      </section>;
    })}
    <p className={cx("field-hint")}>This view describes the design. Run a check on the source code to get findings.</p>
  </div>;
}
