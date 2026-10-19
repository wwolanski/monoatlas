import { ArrowRightIcon, CheckCircledIcon, ChevronDownIcon, ChevronRightIcon, CodeIcon, Cross2Icon, FileIcon, InfoCircledIcon, LayersIcon, ResetIcon, StackIcon } from "@radix-ui/react-icons";
import { Button, Dialog, IconButton, Select, SegmentedControl, TextField, Tooltip } from "@radix-ui/themes";
import { ArrowRightLeft, Braces, Database, FileCode2, FolderTree, GitBranch, Group, Layers3, Link2, ListFilter, Network, Package, PanelsTopLeft, Plug, Radio, RefreshCw, Router, Scale, Workflow, type LucideIcon } from "lucide-react";
import { useMemo, useState, type CSSProperties, type ReactElement } from "react";

import { architectureDecisionCatalog, setArchitectureExtension } from "#src/architecture/decisions.js";
import { createReferenceArchitecture } from "#src/architecture/reference.js";
import { AppShell, CopyButton, EmptyState, PanelHeading, SearchField, StatusBadge } from "@web/components.js";
import { buildReferenceTree, filterReferenceTree } from "@web/reference-tree.js";

import type { ReferenceNode, ReferenceTreeNode } from "@web/reference-tree.types.js";

type SeedMode = "preview" | "generate";

interface DecisionOption {
  label: string;
  description: string;
  identity: SemanticIdentity;
  affects?: string[];
}

interface SemanticIdentity {
  icon: string;
  color: string;
}

interface DecisionDefinition {
  label: string;
  description: string;
  scope: "repository" | "feature";
  requires?: string;
  module: string;
  affects: string[];
  identity: SemanticIdentity;
  default: string;
  options: Record<string, DecisionOption>;
}

interface ExtensionDefinition {
  label: string;
  description: string;
  default: boolean;
  module: string;
  requires?: string[];
}

interface ModuleDefinition {
  label: string;
  description: string;
  scope: "repository" | "feature";
  extension?: string;
  identity: SemanticIdentity;
}

interface PolicyCheck {
  kind: "structure" | "imports" | "review";
  rules: string[];
  description: string;
}

interface PolicyBinding {
  id: string;
  label: string;
  description: string;
  modules: string[];
  checks: PolicyCheck[];
}

interface ArchitectureFlow {
  id: string;
  from: string;
  via?: string;
  to: string;
  kind: "dependency" | "event";
  description: string;
}

interface BlueprintDefinition {
  decisions: Record<string, string>;
  extensions: Record<string, boolean>;
  policies: string[];
}

interface DecisionCatalog {
  version: number;
  blueprints: Record<string, BlueprintDefinition>;
  decisions: Record<string, DecisionDefinition>;
  extensions: Record<string, ExtensionDefinition>;
  modules: Record<string, ModuleDefinition>;
  policies: Record<string, Omit<PolicyBinding, "id">>;
}

interface ArchitectureChoices {
  decisions: Record<string, string>;
  extensions: Record<string, boolean>;
}

interface ArchitectureDecision {
  id: string;
  value: string;
  scope: string;
  owner: string;
  source: string;
  active: boolean;
  module: string;
  affectedModules: string[];
}

interface ArchitectureExtension {
  id: string;
  requested: boolean;
  enabled: boolean;
  blockedBy: string[];
}

interface ArchitectureModule {
  id: string;
  label: string;
  identity: SemanticIdentity;
  enabled: boolean;
  decisions: string[];
  affectedBy: string[];
  requires: string[];
}

interface ReferenceArchitecture {
  profile: string;
  version: number;
  architecture: Record<string, unknown>;
  nodes: ReferenceNode[];
  decisionRecord?: ArchitectureDecision[];
  extensionRecord?: ArchitectureExtension[];
  moduleRecord?: ArchitectureModule[];
  policyBindings?: PolicyBinding[];
  flows?: ArchitectureFlow[];
}

interface StructureRoleInfo {
  label: string;
  color: string;
}

interface StateGuideEntry {
  name: string;
  location: string;
  layer: "ui" | "application" | "composition" | "infrastructure";
}

interface ReferenceRowsProps {
  nodes: readonly ReferenceTreeNode[];
  depth?: number;
  collapsed: ReadonlySet<string>;
  toggle: (path: string) => void;
  selected: string;
  select: (path: string) => void;
  searching: boolean;
}

interface SeedDialogProps {
  featureName: string;
  options: ArchitectureChoices;
  disabled: boolean;
}

interface ConfigurationProps {
  featureName: string;
  setFeatureName: (name: string) => void;
  options: ArchitectureChoices;
  updateDecision: (id: string, value: string) => void;
  updateExtension: (id: string, enabled: boolean) => void;
  moduleRecord?: ArchitectureModule[];
  decisionRecord?: ArchitectureDecision[];
  valid: boolean;
  reset: () => void;
}

interface NodeInspectorProps {
  node: ReferenceNode;
  decisionRecord?: ArchitectureDecision[];
  policyBindings?: PolicyBinding[];
  flows?: ArchitectureFlow[];
}

const catalog = architectureDecisionCatalog as DecisionCatalog;
const blueprint = "feature-layered";
const baseline = catalog.blueprints[blueprint];
const extensions = Object.entries(catalog.extensions);
const decisions = Object.entries(catalog.decisions);
const semanticIcons: Record<string, LucideIcon> = {
  workflow: Workflow,
  router: Router,
  network: Network,
  database: Database,
  panels: PanelsTopLeft,
  layers: Layers3,
  plug: Plug,
  "arrow-right-left": ArrowRightLeft,
  braces: Braces,
  "list-filter": ListFilter,
  "refresh-cw": RefreshCw,
  group: Group,
  split: GitBranch,
  "file-code": FileCode2,
  "folder-tree": FolderTree,
  "git-branch": GitBranch,
  radio: Radio,
  link: Link2,
  package: Package,
  scale: Scale,
};
const DEFAULTS: ArchitectureChoices = {
  extensions: { ...baseline.extensions },
  decisions: { ...baseline.decisions },
};
const ROLES: Record<string, StructureRoleInfo> = {
  domain: { label: "Domain", color: "amber" }, application: { label: "Application", color: "blue" },
  infrastructure: { label: "Infrastructure", color: "violet" }, ui: { label: "UI", color: "green" },
  composition: { label: "Composition", color: "pink" }, state: { label: "State", color: "blue" },
  feature: { label: "Feature", color: "violet" }, features: { label: "Features", color: "violet" },
  shared: { label: "Shared", color: "gray" }, "public-api": { label: "Public API", color: "blue" },
  package: { label: "Package", color: "amber" }, packages: { label: "Packages", color: "amber" },
  tests: { label: "Tests", color: "green" }, entrypoint: { label: "Entrypoint", color: "blue" },
};
const STATE_GUIDE: readonly StateGuideEntry[] = [
  { name: "Component", location: "Beside its component", layer: "ui" },
  { name: "Feature", location: "application/state", layer: "application" },
  { name: "Application", location: "app/state", layer: "composition" },
  { name: "Server cache", location: "infrastructure/api", layer: "infrastructure" },
];

function initialChoices(): ArchitectureChoices {
  return { decisions: { ...DEFAULTS.decisions }, extensions: { ...DEFAULTS.extensions } };
}

function activeDecisionChoices(options: ArchitectureChoices): Record<string, string> {
  return Object.fromEntries(decisions.filter(([id, definition]) =>
    (!definition.requires || options.extensions[definition.requires]) && options.decisions[id] !== baseline.decisions[id],
  ).map(([id]) => [id, options.decisions[id]]));
}

function explicitExtensionChoices(options: ArchitectureChoices): Record<string, boolean> {
  return Object.fromEntries(extensions.filter(([id]) => options.extensions[id] !== baseline.extensions[id]).map(([id]) => [id, options.extensions[id]]));
}

function updateExtensionChoices(options: ArchitectureChoices, id: string, enabled: boolean): ArchitectureChoices {
  return setArchitectureExtension(options, id, enabled);
}

function FolderIcon({ role, file = false }: { role: string; file?: boolean }): ReactElement {
  const color = ROLES[role]?.color ?? "gray";
  return <span className={`folder-icon folder-${color}`} aria-hidden="true">{file ? <FileIcon /> : <svg viewBox="0 0 20 20" fill="none"><path d="M2.4 5a1.6 1.6 0 0 1 1.6-1.6h4l1.7 2h6.3A1.6 1.6 0 0 1 17.6 7v8A1.6 1.6 0 0 1 16 16.6H4A1.6 1.6 0 0 1 2.4 15V5Z" fill="currentColor" opacity=".13" /><path d="M2.4 5a1.6 1.6 0 0 1 1.6-1.6h4l1.7 2h6.3A1.6 1.6 0 0 1 17.6 7v8A1.6 1.6 0 0 1 16 16.6H4A1.6 1.6 0 0 1 2.4 15V5Z" stroke="currentColor" strokeWidth="1.3" /></svg>}</span>;
}

function SemanticMark({ identity, className = "" }: { identity: SemanticIdentity; className?: string }): ReactElement {
  const Icon = semanticIcons[identity.icon] ?? Package;
  return <span className={`semantic-mark ${className}`} data-color={identity.color} aria-hidden="true"><Icon data-color={identity.color} data-icon={identity.icon} /></span>;
}

function ModuleLabel({ id }: { id: string }): ReactElement {
  const module = catalog.modules[id];
  return <span className="module-identity-label">{module && <SemanticMark identity={module.identity} className="flow-identity" />}<span>{module?.label ?? id}</span></span>;
}

function DecisionSelect({ label, value, options, onValueChange }: {
  label: string;
  value: string;
  options: Record<string, DecisionOption>;
  onValueChange: (value: string) => void;
}): ReactElement {
  const selectedOption = options[value];
  return <div className="field"><span className="field-label sr-only">{label}</span><Select.Root value={value} onValueChange={onValueChange}>
    <Select.Trigger aria-label={label} className="field-select" variant="surface">
      {selectedOption && <><SemanticMark identity={selectedOption.identity} className="select-identity" /><span>{selectedOption.label}</span></>}
    </Select.Trigger>
    <Select.Content position="popper">{Object.entries(options).map(([optionId, option]) => <Select.Item key={optionId} value={optionId} textValue={option.label}>
      <span className="select-option"><SemanticMark identity={option.identity} className="select-identity" /><span>{option.label}</span></span>
    </Select.Item>)}</Select.Content>
  </Select.Root></div>;
}

function ReferenceRows({ nodes, depth = 0, collapsed, toggle, selected, select, searching }: ReferenceRowsProps): ReactElement {
  const depthStyle: CSSProperties & { "--depth": number } = { "--depth": depth };
  return <ul className={depth === 0 ? "file-tree" : "file-tree-children"}>
    {nodes.map((node) => {
      const open = searching || !collapsed.has(node.path);
      return <li key={node.path}>
        <div className={`file-row${selected === node.path ? " is-selected" : ""}`} style={depthStyle}>
          {node.children.length > 0 ? <button className="tree-toggle" aria-expanded={open} aria-label={`${open ? "Collapse" : "Expand"} ${node.path}`} onClick={() => toggle(node.path)} disabled={searching}>{open ? <ChevronDownIcon /> : <ChevronRightIcon />}</button> : <span className="tree-toggle-placeholder" />}
          <button className="file-select" aria-label={`Inspect ${node.path}`} aria-pressed={selected === node.path} onClick={() => select(node.path)}>
            {node.module && catalog.modules[node.module]
              ? <SemanticMark identity={catalog.modules[node.module].identity} className="tree-identity" />
              : <FolderIcon role={node.role} file={node.kind === "file"} />}
            <span className="file-name">{node.path.split("/").at(-1)}{node.kind === "directory" && <span className="folder-slash">/</span>}</span>
            {node.template && <span className="template-marker">template</span>}
            {node.presence === "illustrative" && <span className="template-marker">example</span>}
            <span className={`file-role role-${ROLES[node.role]?.color ?? "gray"}`}>{ROLES[node.role]?.label ?? node.role}</span>
            <span className={`coverage-marker ${node.coverage}`} title={node.coverage === "enforced" ? "Checked boundary" : "Architectural guidance"} aria-label={node.coverage === "enforced" ? "Checked boundary" : "Architectural guidance"} />
          </button>
        </div>
        {open && node.children.length > 0 && <ReferenceRows nodes={node.children} depth={depth + 1} collapsed={collapsed} toggle={toggle} selected={selected} select={select} searching={searching} />}
      </li>;
    })}
  </ul>;
}

function SeedDialog({ featureName, options, disabled }: SeedDialogProps): ReactElement {
  const [mode, setMode] = useState<SeedMode>("preview");
  const extensionArgs = extensions.filter(([id]) => options.extensions[id] !== baseline.extensions[id]).map(([id]) => `--extension ${id}=${options.extensions[id] ? "true" : "false"}`).join(" ");
  const decisionArgs = decisions.filter(([id, definition]) =>
    (!definition.requires || options.extensions[definition.requires]) && options.decisions[id] !== baseline.decisions[id],
  ).map(([id]) => `--decision ${id}=${options.decisions[id]}`).join(" ");
  const command = `repoatlas seed --architecture-version ${catalog.version} ${extensionArgs} ${decisionArgs} --feature ${featureName}${mode === "preview" ? " --dry-run" : ""}`;
  const handleModeChange = (value: string): void => {
    if (value === "preview" || value === "generate") setMode(value);
  };
  return <Dialog.Root>
    <Dialog.Trigger><Button className="seed-button" disabled={disabled}><CodeIcon />Preview seed<ArrowRightIcon /></Button></Dialog.Trigger>
    <Dialog.Content maxWidth="620px" className="seed-dialog">
      <div className="dialog-heading"><Dialog.Title>Start with this structure</Dialog.Title><Dialog.Close><IconButton color="gray" variant="ghost" aria-label="Close seed preview"><Cross2Icon /></IconButton></Dialog.Close></div>
      <Dialog.Description size="2" color="gray">Run this command in your new repository. Your selected decisions are included.</Dialog.Description>
      <SegmentedControl.Root aria-label="Seed command mode" value={mode} onValueChange={handleModeChange} className="seed-mode"><SegmentedControl.Item value="preview">Preview changes</SegmentedControl.Item><SegmentedControl.Item value="generate">Generate files</SegmentedControl.Item></SegmentedControl.Root>
      <div className="code-block"><div className="code-block-heading"><span>TERMINAL</span><CopyButton value={command} label="Copy command" /></div><pre><code>{command}</code></pre></div>
      <div className="seed-checklist"><p><CheckCircledIcon />{mode === "preview" ? "Dry run shows the file plan without writing." : "Creates folders, entrypoints and RepoAtlas configuration."}</p><p><CheckCircledIcon />Existing files are checked before any changes.</p></div>
      <p className="caption">A TypeScript foundation. Add your framework and build tool when you’re ready. Example nodes illustrate possible structure.</p>
    </Dialog.Content>
  </Dialog.Root>;
}

function Configuration({ featureName, setFeatureName, options, updateDecision, updateExtension, moduleRecord = [], decisionRecord = [], valid, reset }: ConfigurationProps): ReactElement {
  const activeExtensionIds = new Set(moduleRecord.filter((module) => module.enabled).flatMap((module) =>
    extensions.filter(([, definition]) => definition.module === module.id).map(([id]) => id),
  ));
  const moduleCards = Object.entries(catalog.modules).map(([id, module]) => ({
    id,
    module,
    extension: extensions.find(([, definition]) => definition.module === id),
    decisions: decisions.filter(([, definition]) => definition.module === id),
  })).filter(({ extension, decisions: ownedDecisions }) => extension || ownedDecisions.length > 0);
  const orderedModuleCards = [
    ...moduleCards.filter(({ extension }) => extension),
    ...moduleCards.filter(({ extension }) => !extension),
  ];
  return <div className="sidebar-inner">
    <PanelHeading eyebrow="WORKSPACE" title="Configuration"><Tooltip content="Reset configuration"><IconButton size="1" variant="ghost" color="gray" aria-label="Reset configuration" onClick={reset}><ResetIcon /></IconButton></Tooltip></PanelHeading>
    <div className="profile-card"><span className="profile-icon"><LayersIcon /></span><div><strong>Feature layered</strong><span>Decision-based architecture</span></div><StatusBadge>v{catalog.version}</StatusBadge></div>
    <section className="config-section"><h3 className="section-label">MODULE</h3>
      <label className="field"><span className="field-label">Feature name</span><TextField.Root aria-label="Feature name" value={featureName} onChange={(event) => setFeatureName(event.target.value)} aria-invalid={!valid} aria-describedby={!valid ? "feature-error" : undefined} placeholder="orders" /></label>
      {!valid ? <p className="field-error" id="feature-error" role="alert">Start with a letter. Use letters, numbers, hyphens or underscores.</p> : <p className="field-hint">One business capability, one owner.</p>}
    </section>
    <section className="config-section module-config-section"><h3 className="section-label">MODULES &amp; CAPABILITIES</h3>
      {orderedModuleCards.map(({ id, module, extension, decisions: ownedDecisions }) => {
        const extensionId = extension?.[0];
        const extensionDefinition = extension?.[1];
        const requested = extensionId ? options.extensions[extensionId] : true;
        const prerequisites = extensionDefinition?.requires ?? [];
        const missingRequirements = prerequisites.filter((required) => !activeExtensionIds.has(required));
        const canEnable = missingRequirements.length === 0;
        return <div className="module-card" key={id} role="group" aria-label={module.label}>
          <div className="module-card-heading"><SemanticMark identity={module.identity} /><h4>{module.label}</h4>
            {extensionId && extensionDefinition && <button className="capability-switch" type="button" role="switch" aria-label={extensionDefinition.label} aria-checked={requested} disabled={!canEnable} data-color={module.identity.color} onClick={() => updateExtension(extensionId, !requested)}><span>{requested ? "On" : "Off"}</span><span className="switch-track" aria-hidden="true"><span className="switch-thumb" /></span></button>}
          </div>
          <p className="module-card-description">{module.description}</p>
          {extensionId && !canEnable && <p className="module-requirement">Enable {missingRequirements.map((requirement) => catalog.extensions[requirement]?.label ?? requirement).join(", ")} first.</p>}
          {ownedDecisions.filter(([, definition]) => !definition.requires || options.extensions[definition.requires]).map(([decisionId, definition]) => {
            const selectedValue = options.decisions[decisionId] ?? baseline.decisions[decisionId];
            const selectedOption = definition.options[selectedValue];
            const decisionControl = <DecisionSelect label={definition.label} value={selectedValue} options={definition.options} onValueChange={(value) => updateDecision(decisionId, value)} />;
            const affectedIds = decisionRecord.find((decision) => decision.id === decisionId)?.affectedModules ?? [];
            const crossModuleEffects = affectedIds.filter((affectedId) => affectedId !== id);
            return <div className="module-decision" key={decisionId}>
              <div className="module-decision-heading"><SemanticMark identity={definition.identity} /><span>{definition.label}</span><span className="decision-scope">{definition.scope}</span></div>
              {decisionControl}
              <p className="field-hint">{selectedOption?.description ?? definition.description}</p>
              {crossModuleEffects.length > 0 && <div className="influence-chips" role="list" aria-label={`Modules affected by ${definition.label}`}>
                {crossModuleEffects.map((affectedId) => <span className="influence-chip" key={affectedId} role="listitem">{catalog.modules[affectedId] && <SemanticMark identity={catalog.modules[affectedId].identity} className="chip-identity" />}<span>{catalog.modules[affectedId]?.label ?? affectedId}</span></span>)}
              </div>}
            </div>;
          })}
        </div>;
      })}
    </section>
    <div className="sidebar-bottom"><div className="sidebar-tip"><InfoCircledIcon /><p>Changes update the reference instantly. Your repository stays untouched.</p></div><SeedDialog featureName={featureName.trim()} options={options} disabled={!valid} /><p className="caption centered">Ready to scaffold with <code>repoatlas seed</code></p></div>
  </div>;
}

function NodeInspector({ node, decisionRecord = [], policyBindings = [], flows = [] }: NodeInspectorProps): ReactElement {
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

export function StructurePage(): ReactElement {
  const [featureName, setFeatureName] = useState("orders");
  const [options, setOptions] = useState<ArchitectureChoices>(initialChoices);
  const [search, setSearch] = useState("");
  const [selectedPath, setSelectedPath] = useState("src/features/orders");
  const [collapsed, setCollapsed] = useState(() => new Set(["src/app", "src/shared"]));
  const valid = /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(featureName.trim());
  const reference: ReferenceArchitecture = useMemo(() => createReferenceArchitecture({ featureName: valid ? featureName.trim() : "orders", architecture: { profile: blueprint, version: catalog.version, blueprint, decisions: activeDecisionChoices(options), extensions: explicitExtensionChoices(options) } }) as ReferenceArchitecture, [featureName, valid, options]);
  const tree = useMemo(() => filterReferenceTree(buildReferenceTree(reference.nodes), search), [reference, search]);
  const selected: ReferenceNode | undefined = reference.nodes.find((node) => node.path === selectedPath) ?? reference.nodes.find((node) => node.role === "feature");
  const toggle = (path: string): void => setCollapsed((previous) => { const next = new Set(previous); if (next.has(path)) next.delete(path); else next.add(path); return next; });
  return <AppShell page="structure"
    sidebar={<Configuration featureName={featureName} setFeatureName={setFeatureName} options={options} moduleRecord={reference.moduleRecord} decisionRecord={reference.decisionRecord} valid={valid} updateDecision={(id, value) => setOptions((previous) => ({ ...previous, decisions: { ...previous.decisions, [id]: value } }))} updateExtension={(id, enabled) => setOptions((previous) => updateExtensionChoices(previous, id, enabled))} reset={() => { setOptions(initialChoices()); setFeatureName("orders"); }} />}
    toolbar={<><div className="toolbar-title"><StackIcon /><span>Explorer</span><span className="toolbar-separator">/</span><span className="muted">Reference</span></div><SearchField label="Search structure" placeholder="Find a file, folder or rule…" value={search} onChange={setSearch} /></>}
    inspector={selected ? <NodeInspector node={selected} decisionRecord={reference.decisionRecord} policyBindings={reference.policyBindings} flows={reference.flows} /> : <EmptyState title="No structure available">The reference architecture has no nodes to inspect.</EmptyState>}
    footer={<><span><span className="local-indicator" />Live reference</span><span>{reference.nodes.filter((node) => node.kind === "directory").length} folders <span className="footer-dot">·</span> {reference.nodes.filter((node) => node.kind === "file").length} files <span className="footer-dot">·</span> feature-layered v{reference.version}</span></>}
  >
    <div className="explorer-heading"><div><span className="section-label">PROJECT FILES</span><span className="entry-count">{reference.nodes.length}</span></div><div className="explorer-actions"><Tooltip content="Expand all folders"><IconButton size="1" variant="ghost" color="gray" aria-label="Expand all" onClick={() => setCollapsed(new Set())}><ChevronDownIcon /></IconButton></Tooltip><Tooltip content="Collapse all folders"><IconButton size="1" variant="ghost" color="gray" aria-label="Collapse all" onClick={() => setCollapsed(new Set(reference.nodes.map((node) => node.path)))}><ChevronRightIcon /></IconButton></Tooltip></div></div>
    {tree.length ? <ReferenceRows nodes={tree} collapsed={collapsed} toggle={toggle} selected={selected?.path ?? ""} select={setSelectedPath} searching={Boolean(search.trim())} /> : <EmptyState title="No matching files or folders">Try a role, a folder name or a rule ID.</EmptyState>}
    <div className="explorer-footnote"><InfoCircledIcon /><span>A reference layout for your next project. Select a node to explore its responsibility.</span></div>
  </AppShell>;
}
