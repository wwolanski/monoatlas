import { ArrowRightIcon, InfoCircledIcon } from "@radix-ui/react-icons";
import { type ReactElement } from "react";

import { PanelHeading, StatusBadge } from "@web/shared/ui/fields.js";

import type { ReferenceNode } from "@web/features/structure/domain/reference-tree.types.js";
import type { ArchitectureDecision, ArchitectureFlow, PolicyBinding } from "@web/features/structure/domain/structure.types.js";
import { catalog, ROLES, STATE_GUIDE } from "@web/features/structure/ui/structure-model.js";
import { FolderIcon, ModuleLabel, SemanticMark } from "@web/features/structure/ui/structure-visuals.js";


interface NodeInspectorProps { node: ReferenceNode; decisionRecord?: ArchitectureDecision[]; policyBindings?: PolicyBinding[]; flows?: ArchitectureFlow[]; }

export function NodeInspector({ node, decisionRecord = [], policyBindings = [], flows = [] }: NodeInspectorProps): ReactElement {
  const role = ROLES[node.role];
  const moduleId = node.module ?? (catalog.modules[node.role] ? node.role : undefined);
  const visibleFlows = flows.filter((flow) => !moduleId || [flow.from, flow.via, flow.to].includes(moduleId));
  const visiblePolicies = policyBindings.filter((policy) => !moduleId || policy.modules.includes(moduleId));
  const presence = node.presence ?? (node.required ? "required" : "optional");
  const presenceDescription = presence === "illustrative"
    ? "Example only. This location illustrates one possible structure; structural and import checks do not enforce its design intent."
    : presence === "required"
      ? "This location is part of the reference architecture. Applicable structural and import rules check its declared boundaries."
      : "This location is available when it fits the feature. Applicable structural and import rules check declared boundaries.";
  return <>
    <PanelHeading eyebrow="INSPECTOR" title="Node details"><span className="panel-heading-icon"><InfoCircledIcon /></span></PanelHeading>
    <section className="inspector-section node-details">
      <div className="node-heading"><span className={`node-avatar role-${role?.color ?? "gray"}`}><FolderIcon role={node.role} file={node.kind === "file"} /></span><div><h3>{node.path.split("/").at(-1)}</h3><span className="muted">{role?.label ?? node.role}</span></div></div>
      <code className="node-path">{node.path}</code>
      <p className="node-description">{node.description}</p>
      {moduleId && catalog.modules[moduleId] && <div className="node-module-label"><SemanticMark identity={catalog.modules[moduleId].identity} /><span>Owned by {catalog.modules[moduleId].label}</span></div>}
      <div className="badge-group"><StatusBadge tone={node.coverage === "enforced" ? "success" : "info"}>{node.coverage === "enforced" ? "Checked boundary" : "Guidance"}</StatusBadge><StatusBadge>{presence === "illustrative" ? "Example" : node.template ? "Reference only" : presence === "required" ? "Required" : "Optional"}</StatusBadge></div>
      <p className="field-hint">{presenceDescription}</p>
      <dl className="metadata-list"><div><dt>Type</dt><dd>{node.kind === "directory" ? "Directory" : "File"}</dd></div>{node.kind === "directory" && <div><dt>Organization</dt><dd>{node.open ? "Open within this role" : "Declared children"}</dd></div>}</dl>
    </section>
    <section className="inspector-section"><h3 className="section-label">ARCHITECTURE DECISIONS</h3><p className="field-hint">Each entry records its selected value and where that value came from.</p><dl className="metadata-list">{decisionRecord.filter((decision) => decision.active && (!moduleId || decision.module === moduleId || decision.affectedModules.includes(moduleId))).map((decision) => {
      const label = catalog.decisions[decision.id]?.label ?? decision.id;
      const source = decision.source === "blueprint" ? "the blueprint default" : decision.source === "configuration" ? "repository configuration" : "feature configuration";
      return <div key={decision.id}><dt>{label}</dt><dd>{decision.value} · {decision.scope} scope, owned by {decision.owner}; from {source}</dd></div>;
    })}</dl></section>
    {node.provenance && node.provenance.length > 0 && <section className="inspector-section"><h3 className="section-label">DECISION ORIGIN</h3><p className="field-hint">These entries explain which architecture input contributed to this node. They describe the reference source; only the listed structural and import rules are checked.</p><dl className="metadata-list">{node.provenance.map((origin, index) => <div key={`${origin.kind}-${origin.id}-${index}`}><dt>{origin.kind}: {origin.id}</dt><dd>{[origin.value !== undefined ? `value ${origin.value}` : "", origin.scope ? `scope ${origin.scope}` : "", origin.owner ? `owner ${origin.owner}` : "", origin.source ? `source ${origin.source}` : ""].filter(Boolean).join(" · ") || "Architecture reference"}</dd></div>)}</dl></section>}
    <section className="inspector-section"><h3 className="section-label">RELATED RULES <span>{node.rules.length}</span></h3><div className="rule-links">{node.rules.map((rule) => <a key={rule} className="rule-badge" href={`./index.html?rule=${encodeURIComponent(rule)}`}>{rule}<ArrowRightIcon /></a>)}</div><p className="field-hint">Open a rule to inspect its reasoning and configuration.</p></section>
    {visibleFlows.length > 0 && <section className="inspector-section"><h3 className="section-label">ARCHITECTURE FLOWS</h3>{visibleFlows.map((flow) => <div className="architecture-flow" key={flow.id}>
      <div className="flow-route"><ModuleLabel id={flow.from} />{flow.via && <><ArrowRightIcon /><ModuleLabel id={flow.via} /></>}<ArrowRightIcon /><ModuleLabel id={flow.to} /><StatusBadge tone={flow.kind === "event" ? "info" : "neutral"}>{flow.kind}</StatusBadge></div>
      <p>{flow.description}</p>
    </div>)}</section>}
    {visiblePolicies.length > 0 && <section className="inspector-section"><h3 className="section-label">AVAILABLE CHECKS</h3><p className="field-hint">These checks are declared by this architecture. Repository rule settings may change or disable them.</p>{visiblePolicies.map((policy) => <div className="policy-coverage" key={policy.id}>
      <strong>{policy.label}</strong><p>{policy.description}</p>
      {policy.checks.map((check, index) => <div className="policy-check" key={`${check.kind}-${index}`}><span className="policy-check-kind">{check.kind === "review" ? "Code review" : check.kind}</span><span>{check.description}</span>{check.rules.length > 0 && <div className="rule-links">{check.rules.map((rule) => <a key={rule} className="rule-badge" href={`./index.html?rule=${encodeURIComponent(rule)}`}>{rule}<ArrowRightIcon /></a>)}</div>}</div>)}
    </div>)}</section>}
    <section className="inspector-section"><h3 className="section-label">READING THE TREE</h3><div className="legend-line"><span className="coverage-marker enforced" /><div><strong>Checked boundary</strong><p>Structure and import rules apply.</p></div></div><div className="legend-line"><span className="coverage-marker guidance" /><div><strong>Architectural guidance</strong><p>Responsibility requires code review.</p></div></div><p className="field-hint">A checked location is not a proof of business correctness.</p></section>
    <section className="inspector-section state-guide"><h3 className="section-label">STATE OWNERSHIP</h3>{STATE_GUIDE.map(({ name, location, layer }) => <div className="state-guide-row" key={name}><span className={`layer-dot role-${ROLES[layer]?.color ?? "gray"}`} /><span>{name}</span><code>{location}</code></div>)}</section>
  </>;
}
