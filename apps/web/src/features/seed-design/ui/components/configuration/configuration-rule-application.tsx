import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { parameterLabel, readableValue } from "@web/shared/ui/architecture/model/policy-effect-presentation.js";
import { Entity } from "@web/shared/ui/components/entity.js";
import { keyedEntries } from "@web/shared/ui/keyed-entries.js";

import styles from "@web/features/seed-design/ui/components/configuration/configuration-policy-effects.module.css";
import { applicationParameterChanges, boundaryPaths, policyValue } from "@web/features/seed-design/ui/model/policy-check-presentation.js";


import type { RuleApplication } from "@monoatlas/analyzer/architecture";
import type { ReactElement } from "react";

export function ConfigurationRuleApplication({ application, before, comparing = false }: { application: RuleApplication; before?: RuleApplication | null; comparing?: boolean }): ReactElement {
  const parameters = before && comparing ? applicationParameterChanges(before, application) : [];
  const added = before && comparing ? boundaryPaths(application.target.paths.filter((path) => !before.target.paths.includes(path))) : [];
  const removed = before && comparing ? boundaryPaths(before.target.paths.filter((path) => !application.target.paths.includes(path))) : [];
  const activationChanged = comparing && before?.applicability !== application.applicability;
  const pathLabel = (path: string): string => {
    const segments = path.split("/");
    const owner = application.owner === "repository" ? -1 : segments.indexOf(application.owner);
    return owner >= 0 ? segments.slice(owner + 1).join("/") || path : path;
  };
  const label = catalog.policyEffects.definitions.find(({ id }) => id === application.target.id)?.label;
  return <div className={`${styles["configuration-rule-application"]}`}>
    <div className={styles.applicationTitle}><Entity kind="target" size={23} />Rule application <span>{application.owner === "repository" ? "Whole app" : application.owner}</span></div>
    {activationChanged && <p className={`${styles["configuration-check-change"]}`}>{application.applicability === "applicable" ? "New requirement for this choice" : application.applicability === "out-of-scope" ? "No longer required for this choice" : "Activation needs configuration"}</p>}
    {!application.controls.enabled && <p>Disabled in configuration.</p>}
    {application.applicability === "out-of-scope" && !activationChanged && <p>Not required for this choice.</p>}
    {application.applicability === "unknown" && <p>More configuration is needed to determine whether this requirement applies.</p>}
    {parameters.length > 0 && <dl className={`${styles["configuration-check-diff"]}`} aria-label="Changed parameters">{parameters.map((parameter) => <div key={parameter.label}><dt>{parameter.label}</dt><dd><span>{parameter.before}</span><span aria-hidden="true"> → </span><strong>{parameter.after}</strong></dd></div>)}</dl>}
    {(added.length > 0 || removed.length > 0) && <div className={`${styles["configuration-check-path-diff"]}`} aria-label="Changed locations">
      {removed.map((path) => <p key={`removed:${path}`}><span>−</span><code title={path}>{pathLabel(path)}</code></p>)}
      {added.map((path) => <p key={`added:${path}`}><span>+</span><code title={path}>{pathLabel(path)}</code></p>)}
    </div>}
    <details className={`${styles["configuration-policy-disclosure"]}`}><summary>{label ?? "Scope & conditions"}</summary>
      <div className={`${styles["configuration-policy-disclosure-body"]}`}>
        {application.target.paths.length > 0 && <div><h5>Locations</h5><ul>{boundaryPaths(application.target.paths).map((path) => <li key={path}><code>{path}</code></li>)}</ul></div>}
        <dl>{Object.entries(application.parameters).map(([key, value]) => {
          const input = catalog.policyEffects.definitions.find(({ id }) => id === application.target.id)?.parameters[key];
          const decisionId = input?.source === "decision" ? input.id : undefined;
          return <div key={key}><dt>{parameterLabel(key, decisionId)}</dt><dd>{typeof value === "string" || value === null ? readableValue(key, value, decisionId) : policyValue(value)}</dd></div>;
        })}</dl>
        {application.conditions.length > 0 && <ul>{keyedEntries(application.conditions).map(({ item: condition, key }) => <li key={key}>{condition && typeof condition === "object" && "description" in condition ? String(condition.description) : "Evaluated against source code at this location."}</li>)}</ul>}
        {application.controls.severity !== "error" && <p>Reports as {application.controls.severity}.</p>}
        {application.controls.exceptions.length > 0 && <p>Excluded paths: {application.controls.exceptions.join(", ")}</p>}
      </div>
    </details>
  </div>;
}
