import { getRepositoryRuleLocations, getRuleInspection } from "@monoatlas/analyzer/architecture";
import { Button, Dialog, IconButton } from "@radix-ui/themes";
import { ArrowUpRight, ChevronDown, ChevronRight, Lightbulb, Wrench, X } from "lucide-react";
import { useMemo, useState, type ReactElement } from "react";

import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { parameterLabel, readableValue } from "@web/shared/ui/architecture/model/policy-effect-presentation.js";
import { byCode } from "@web/shared/ui/architecture/model/rule-catalog.js";
import { Badge } from "@web/shared/ui/components/badge.js";
import { Entity } from "@web/shared/ui/components/entity.js";
import { RuleBadge } from "@web/shared/ui/components/rule-badge.js";
import { StructureIcon } from "@web/shared/ui/components/structure-icon.js";
import { webRoutes } from "@web/shared/ui/routes.js";

import styles from "@web/features/explorer/ui/components/rule-reference.module.css";
import { useExplorer } from "@web/features/explorer/ui/hooks/ui-state/use-explorer.js";

import type { RepositoryModelReference, RuleApplication } from "@monoatlas/analyzer/architecture";
import type { RenderRuleReference } from "@web/shared/ui/rule-reference.types.js";

type RepositoryRuleApplication = RepositoryModelReference["applications"][number]["ruleApplications"][number];

// Only client policy applications have decision parameters. The repository
// also includes system and server requirements with different sources.
function isClientPolicy(item: RepositoryRuleApplication): item is RepositoryRuleApplication & RuleApplication {
  return "parameters" in item && "owner" in item && "conditions" in item && "subject" in item;
}

function ApplicationDetails({ application }: { application: RuleApplication }): ReactElement {
  const { actions, project } = useExplorer();
  const definition = catalog.policyEffects.definitions.find(({ id }) => id === application.target.id);
  return <section>
    <strong>{application.owner === "repository" ? "Whole application" : application.owner} · {definition?.label ?? application.subject.replaceAll("-", " ")}</strong>
    {Object.entries(application.parameters).map(([name, value]) => {
      const input = definition?.parameters[name];
      if (input?.source !== "decision" || typeof value !== "string") {
        return <span key={name}>{parameterLabel(name)} · {typeof value === "string" ? readableValue(name, value) : JSON.stringify(value)}</span>;
      }
      const activates = input.purposes.includes("establishment");
      return <Dialog.Close key={name}>
        <button type="button" className={styles.decision} onClick={() => actions.configure(input.id, application.owner)}>
          <Entity kind="decision" size={25} /><span><small>{activates ? "Required by" : input.purposes.includes("target") ? "Scope set by" : "Configured by"} {parameterLabel(name, input.id)}</small>
            {readableValue(name, value, input.id)}</span><ChevronRight size={14} />
        </button>
      </Dialog.Close>;
    })}
    {application.target.paths.length > 0 && <span className={styles.pathLabel}>Where MonoAtlas looks</span>}
    {application.target.paths.map((path) => project.entries.some((node) => node.path === path)
      ? <Dialog.Close key={path}><button type="button" className={styles.location} onClick={() => actions.inspect(path)}>{path}<ChevronRight size={14} /></button></Dialog.Close>
      : <code key={path}>{path}</code>)}
    <details><summary>Check settings<ChevronDown size={14} /></summary>
      <p>{application.controls.enabled ? "Enabled" : "Disabled"} · {application.controls.severity}</p>
      <p>This view lists project controls. Execution status and evidence appear in analysis results.</p>
      {application.controls.exceptions.length > 0 && <p>Exceptions · {application.controls.exceptions.join(", ")}</p>}
      {Object.entries(application.controls.options).map(([name, value]) => <p key={name}>{parameterLabel(name)} · {JSON.stringify(value)}</p>)}
    </details>
    {application.conditions.length > 0 && <details><summary>When this applies<ChevronDown size={14} /></summary>
      {application.conditions.map((condition) => <p key={JSON.stringify(condition)}>{condition && typeof condition === "object" && "description" in condition
        ? String(condition.description) : "This condition depends on the code at this location."}</p>)}
    </details>}
  </section>;
}

function RuleReader({ code }: { code: string }): ReactElement {
  const { rule, configuration } = getRuleInspection(code);
  const runtime = useExplorer();
  const { project, repository } = runtime;
  const { inspection, reference } = repository;
  const links = useMemo(() => getRepositoryRuleLocations(reference).get(code), [reference, code]);
  const client = reference.applications.find((entry) => entry.id === inspection.applicationId && entry.profile.id === "react-client");
  const applications = client?.ruleApplications.filter(isClientPolicy).filter(({ ruleId, applicability }) =>
    ruleId === code && applicability === "applicable") ?? [];
  const here = inspection.ruleApplications.filter((entry) => entry.ruleId === code && entry.applicability === "applicable");
  const locations = project.entries.filter((node) => links?.has(node.path) || node.rules?.includes(code) ||
    applications.some(({ target }) => target.paths.includes(node.path)));
  return <Dialog.Content maxWidth="578px" className={styles.reader} data-expandable="">
    <header><Entity kind="rule" size={34} /><RuleBadge code={code} />{byCode.get(code)?.group}
      <Dialog.Close><IconButton variant="ghost" color="gray" aria-label="Close"><X size={17} /></IconButton></Dialog.Close></header>
    <Dialog.Title mt="4" size="5">{rule.summary}</Dialog.Title>
    <h3><Lightbulb size={17} />Why it matters</h3>
    <Dialog.Description>{rule.reason}</Dialog.Description>
    <div className={styles.fix}><h3><Wrench size={16} />How to follow it</h3>
      <p>{rule.fix}</p>
      {rule.details.length > 0 && <details><summary>More guidance<ChevronDown size={15} /></summary>
        {rule.details.map((text) => <p key={text}>{text}</p>)}</details>}</div>
    {!applications.length && here.length > 0 && <details>
      <summary><Entity kind="target" size={24} />Rule applications here ({here.length})<ChevronDown size={15} /></summary>
      <p>MonoAtlas found this requirement at the selected location. A check still needs to examine the code.</p>
      {here.map((entry) => <section key={entry.id}>
        <strong>{inspection.path}</strong>
        {entry.importSource?.policies.map((policy) => <span key={policy.id}>{policy.description}</span>)}
        <span>{entry.controls.enabled ? "Enabled" : "Disabled"} · {entry.controls.severity}</span>
        {entry.controls.exceptions.length > 0 && <span>Exceptions · {entry.controls.exceptions.join(", ")}</span>}
      </section>)}
    </details>}
    {applications.length > 0 && <details>
      <summary><Entity kind="target" size={24} />Rule applications ({applications.length})<ChevronDown size={15} /></summary>
      <p>These settings explain why the rule applies in <strong>{client?.id}</strong>. The paths show where MonoAtlas looks for violations.</p>
      {applications.map((application) => <ApplicationDetails key={application.id} application={application} />)}
    </details>}
    <details><summary>Locations in this project ({locations.length})<ChevronDown size={15} /></summary>
      {locations.length ? locations.map((node) => <Dialog.Close key={node.path}>
        <button type="button" className={styles.location} onClick={() => runtime.actions.inspect(node.path)}><StructureIcon node={node} />{node.path}<ChevronRight size={14} /></button>
      </Dialog.Close>) : <p>No generated path links directly to this rule. Some checks apply to a whole project or another architecture.</p>}
    </details>
    <details><summary>Technical details<ChevronDown size={15} /></summary>
      <p>Default severity <Badge variant="dot" tone={configuration.defaults.severity === "error" ? "red" : "amber"}>{configuration.defaults.severity}</Badge></p>
      <p>This guide describes the check. Open an analysis report to see findings in source code.</p>
      <pre>matlas inspect-rule {code}</pre>
    </details>
    <footer><Button asChild><a href={webRoutes.rules + "?rule=" + encodeURIComponent(code)} target="_blank" rel="noreferrer">Open in rule library<ArrowUpRight size={15} /></a></Button></footer>
  </Dialog.Content>;
}

export function RuleReference({ code, presentation }: { code: string; presentation?: Parameters<RenderRuleReference>[1] }): ReactElement {
  const rule = byCode.get(code);
  const [open, setOpen] = useState(false);
  if (!rule) return <RuleBadge code={code} />;
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger>
      <button type="button" className={styles.reference} data-rule-reference="" data-muted={presentation?.muted} aria-label={`Read ${code}: ${rule.summary}`}>
        <RuleBadge code={code} />{presentation?.layout !== "compact" && <span>{rule.summary}</span>}
      </button>
    </Dialog.Trigger>
    {open && <RuleReader code={code} />}
  </Dialog.Root>;
}
