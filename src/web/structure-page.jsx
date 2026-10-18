import { useMemo, useState } from "react";
import { Button, Dialog, IconButton, SegmentedControl, TextField, Tooltip } from "@radix-ui/themes";
import { ArrowRightIcon, CheckCircledIcon, ChevronDownIcon, ChevronRightIcon, CodeIcon, Cross2Icon, CubeIcon, FileIcon, InfoCircledIcon, LayersIcon, ResetIcon, StackIcon } from "@radix-ui/react-icons";

import { createReferenceArchitecture } from "#src/architecture/reference.js";
import { AppShell, CopyButton, EmptyState, FieldSelect, PanelHeading, SearchField, StatusBadge } from "#src/web/components.jsx";
import { buildReferenceTree, filterReferenceTree } from "#src/web/reference-tree.js";

const DEFAULTS = { apiStyle: "read-write", uiStyle: "split", httpClient: "shared" };
const OPTIONS = {
  apiStyle: [{ value: "read-write", label: "Read / write" }, { value: "dto", label: "DTO boundary" }, { value: "flat", label: "Flat API" }],
  uiStyle: [{ value: "split", label: "Components + logic" }, { value: "flat", label: "Flat UI" }],
  httpClient: [{ value: "shared", label: "Shared transport" }, { value: "feature", label: "Feature-owned" }],
};
const ROLES = {
  domain: { label: "Domain", color: "amber" }, application: { label: "Application", color: "blue" },
  infrastructure: { label: "Infrastructure", color: "violet" }, ui: { label: "UI", color: "green" },
  composition: { label: "Composition", color: "pink" }, state: { label: "State", color: "blue" },
  feature: { label: "Feature", color: "violet" }, features: { label: "Features", color: "violet" },
  shared: { label: "Shared", color: "gray" }, "public-api": { label: "Public API", color: "blue" },
  package: { label: "Package", color: "amber" }, packages: { label: "Packages", color: "amber" },
  tests: { label: "Tests", color: "green" }, entrypoint: { label: "Entrypoint", color: "blue" },
};

function FolderIcon({ role, file = false }) {
  const color = ROLES[role]?.color ?? "gray";
  return <span className={`folder-icon folder-${color}`} aria-hidden="true">{file ? <FileIcon /> : <svg viewBox="0 0 20 20" fill="none"><path d="M2.4 5a1.6 1.6 0 0 1 1.6-1.6h4l1.7 2h6.3A1.6 1.6 0 0 1 17.6 7v8A1.6 1.6 0 0 1 16 16.6H4A1.6 1.6 0 0 1 2.4 15V5Z" fill="currentColor" opacity=".13" /><path d="M2.4 5a1.6 1.6 0 0 1 1.6-1.6h4l1.7 2h6.3A1.6 1.6 0 0 1 17.6 7v8A1.6 1.6 0 0 1 16 16.6H4A1.6 1.6 0 0 1 2.4 15V5Z" stroke="currentColor" strokeWidth="1.3" /></svg>}</span>;
}

function ReferenceRows({ nodes, depth = 0, collapsed, toggle, selected, select, searching }) {
  return <ul className={depth === 0 ? "file-tree" : "file-tree-children"}>
    {nodes.map((node) => {
      const open = searching || !collapsed.has(node.path);
      return <li key={node.path}>
        <div className={`file-row${selected === node.path ? " is-selected" : ""}`} style={{ "--depth": depth }}>
          {node.children.length > 0 ? <button className="tree-toggle" aria-expanded={open} aria-label={`${open ? "Collapse" : "Expand"} ${node.path}`} onClick={() => toggle(node.path)} disabled={searching}>{open ? <ChevronDownIcon /> : <ChevronRightIcon />}</button> : <span className="tree-toggle-placeholder" />}
          <button className="file-select" aria-label={`Inspect ${node.path}`} aria-pressed={selected === node.path} onClick={() => select(node.path)}>
            <FolderIcon role={node.role} file={node.kind === "file"} />
            <span className="file-name">{node.path.split("/").at(-1)}{node.kind === "directory" && <span className="folder-slash">/</span>}</span>
            {node.template && <span className="template-marker">template</span>}
            <span className={`file-role role-${ROLES[node.role]?.color ?? "gray"}`}>{ROLES[node.role]?.label ?? node.role}</span>
            <span className={`coverage-marker ${node.coverage}`} title={node.coverage === "enforced" ? "Checked boundary" : "Architectural guidance"} aria-label={node.coverage === "enforced" ? "Checked boundary" : "Architectural guidance"} />
          </button>
        </div>
        {open && node.children.length > 0 && <ReferenceRows nodes={node.children} depth={depth + 1} collapsed={collapsed} toggle={toggle} selected={selected} select={select} searching={searching} />}
      </li>;
    })}
  </ul>;
}

function SeedDialog({ featureName, options, disabled }) {
  const [mode, setMode] = useState("preview");
  const command = `repoatlas seed --feature ${featureName} --api-style ${options.apiStyle} --ui-style ${options.uiStyle} --http-client ${options.httpClient}${mode === "preview" ? " --dry-run" : ""}`;
  return <Dialog.Root>
    <Dialog.Trigger><Button className="seed-button" disabled={disabled}><CodeIcon />Preview seed<ArrowRightIcon /></Button></Dialog.Trigger>
    <Dialog.Content maxWidth="620px" className="seed-dialog">
      <div className="dialog-heading"><Dialog.Title>Start with this structure</Dialog.Title><Dialog.Close><IconButton color="gray" variant="ghost" aria-label="Close seed preview"><Cross2Icon /></IconButton></Dialog.Close></div>
      <Dialog.Description size="2" color="gray">Run this command in your new repository. Your selected layout is included.</Dialog.Description>
      <SegmentedControl.Root aria-label="Seed command mode" value={mode} onValueChange={setMode} className="seed-mode"><SegmentedControl.Item value="preview">Preview changes</SegmentedControl.Item><SegmentedControl.Item value="generate">Generate files</SegmentedControl.Item></SegmentedControl.Root>
      <div className="code-block"><div className="code-block-heading"><span>TERMINAL</span><CopyButton value={command} label="Copy command" /></div><pre><code>{command}</code></pre></div>
      <div className="seed-checklist"><p><CheckCircledIcon />{mode === "preview" ? "Dry run shows the file plan without writing." : "Creates folders, entrypoints and RepoAtlas configuration."}</p><p><CheckCircledIcon />Existing files are checked before any changes.</p></div>
      <p className="caption">A TypeScript foundation. Add your framework and build tool when you’re ready. Package templates are reference examples.</p>
    </Dialog.Content>
  </Dialog.Root>;
}

function Configuration({ featureName, setFeatureName, options, update, valid, reset }) {
  return <div className="sidebar-inner">
    <PanelHeading eyebrow="WORKSPACE" title="Configuration"><Tooltip content="Reset configuration"><IconButton size="1" variant="ghost" color="gray" aria-label="Reset configuration" onClick={reset}><ResetIcon /></IconButton></Tooltip></PanelHeading>
    <div className="profile-card"><span className="profile-icon"><LayersIcon /></span><div><strong>Feature layered</strong><span>Frontend architecture</span></div><StatusBadge>v1</StatusBadge></div>
    <section className="config-section"><h3 className="section-label">MODULE</h3>
      <label className="field"><span className="field-label">Feature name</span><TextField.Root aria-label="Feature name" value={featureName} onChange={(event) => setFeatureName(event.target.value)} aria-invalid={!valid} aria-describedby={!valid ? "feature-error" : undefined} placeholder="orders" /></label>
      {!valid ? <p className="field-error" id="feature-error" role="alert">Start with a letter. Use letters, numbers, hyphens or underscores.</p> : <p className="field-hint">One business capability, one owner.</p>}
    </section>
    <section className="config-section"><h3 className="section-label">ORGANIZATION</h3>
      <FieldSelect label="API layout" value={options.apiStyle} onValueChange={(value) => update("apiStyle", value)} options={OPTIONS.apiStyle} />
      <p className="field-hint">{options.apiStyle === "dto" ? "Separate requests, transport types and mapping." : options.apiStyle === "read-write" ? "Separate queries from commands and mutations." : "Keep a small API in a single directory."}</p>
      <FieldSelect label="UI layout" value={options.uiStyle} onValueChange={(value) => update("uiStyle", value)} options={OPTIONS.uiStyle} />
      <p className="field-hint">{options.uiStyle === "split" ? "Keep presentation and interaction logic distinct." : "Organize presentation within one UI directory."}</p>
      <FieldSelect label="HTTP client" value={options.httpClient} onValueChange={(value) => update("httpClient", value)} options={OPTIONS.httpClient} />
      <p className="field-hint">{options.httpClient === "shared" ? "Reuse transport. Keep endpoints feature-owned." : "Keep transport inside each feature’s infrastructure."}</p>
    </section>
    <div className="sidebar-bottom"><div className="sidebar-tip"><InfoCircledIcon /><p>Changes update the reference instantly. Your repository stays untouched.</p></div><SeedDialog featureName={featureName.trim()} options={options} disabled={!valid} /><p className="caption centered">Ready to scaffold with <code>repoatlas seed</code></p></div>
  </div>;
}

function NodeInspector({ node }) {
  const role = ROLES[node.role];
  return <>
    <PanelHeading eyebrow="INSPECTOR" title="Node details"><span className="panel-heading-icon"><InfoCircledIcon /></span></PanelHeading>
    <section className="inspector-section node-details">
      <div className="node-heading"><span className={`node-avatar role-${role?.color ?? "gray"}`}><FolderIcon role={node.role} file={node.kind === "file"} /></span><div><h3>{node.path.split("/").at(-1)}</h3><span className="muted">{role?.label ?? node.role}</span></div></div>
      <code className="node-path">{node.path}</code>
      <p className="node-description">{node.description}</p>
      <div className="badge-group"><StatusBadge tone={node.coverage === "enforced" ? "success" : "info"}>{node.coverage === "enforced" ? "Checked boundary" : "Guidance"}</StatusBadge><StatusBadge>{node.template ? "Reference only" : node.required ? "Required" : "Optional"}</StatusBadge></div>
      <dl className="metadata-list"><div><dt>Type</dt><dd>{node.kind === "directory" ? "Directory" : "File"}</dd></div>{node.kind === "directory" && <div><dt>Organization</dt><dd>{node.open ? "Open within this role" : "Declared children"}</dd></div>}</dl>
    </section>
    <section className="inspector-section"><h3 className="section-label">RELATED RULES <span>{node.rules.length}</span></h3><div className="rule-links">{node.rules.map((rule) => <a key={rule} className="rule-badge" href={`./index.html?rule=${encodeURIComponent(rule)}`}>{rule}<ArrowRightIcon /></a>)}</div><p className="field-hint">Open a rule to inspect its reasoning and configuration.</p></section>
    <section className="inspector-section"><h3 className="section-label">READING THE TREE</h3><div className="legend-line"><span className="coverage-marker enforced" /><div><strong>Checked boundary</strong><p>Structure and import rules apply.</p></div></div><div className="legend-line"><span className="coverage-marker guidance" /><div><strong>Architectural guidance</strong><p>Responsibility requires code review.</p></div></div><p className="field-hint">A checked location is not a proof of business correctness.</p></section>
    <section className="inspector-section state-guide"><h3 className="section-label">STATE OWNERSHIP</h3>{[
      ["Component", "Beside its component", "ui"], ["Feature", "application/state", "application"], ["Application", "app/state", "composition"], ["Server cache", "infrastructure/api", "infrastructure"],
    ].map(([name, location, layer]) => <div className="state-guide-row" key={name}><span className={`layer-dot role-${ROLES[layer].color}`} /><span>{name}</span><code>{location}</code></div>)}</section>
    <div className="inspector-note"><CubeIcon /><span>Package templates document reusable modules. They are not generated by seed.</span></div>
  </>;
}

export function StructurePage() {
  const [featureName, setFeatureName] = useState("orders");
  const [options, setOptions] = useState(DEFAULTS);
  const [search, setSearch] = useState("");
  const [selectedPath, setSelectedPath] = useState("src/features/orders");
  const [collapsed, setCollapsed] = useState(() => new Set(["src/app", "src/shared", "packages/example-package"]));
  const valid = /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(featureName.trim());
  const reference = useMemo(() => createReferenceArchitecture({ featureName: valid ? featureName.trim() : "orders", architecture: options }), [featureName, valid, options]);
  const tree = useMemo(() => filterReferenceTree(buildReferenceTree(reference.nodes), search), [reference, search]);
  const selected = reference.nodes.find((node) => node.path === selectedPath) ?? reference.nodes.find((node) => node.role === "feature");
  const toggle = (path) => setCollapsed((previous) => { const next = new Set(previous); if (next.has(path)) next.delete(path); else next.add(path); return next; });
  return <AppShell page="structure"
    sidebar={<Configuration featureName={featureName} setFeatureName={setFeatureName} options={options} valid={valid} update={(key, value) => setOptions((previous) => ({ ...previous, [key]: value }))} reset={() => { setOptions(DEFAULTS); setFeatureName("orders"); }} />}
    toolbar={<><div className="toolbar-title"><StackIcon /><span>Explorer</span><span className="toolbar-separator">/</span><span className="muted">Reference</span></div><SearchField label="Search structure" placeholder="Find a file, folder or rule…" value={search} onChange={setSearch} /></>}
    inspector={<NodeInspector node={selected} />}
    footer={<><span><span className="local-indicator" />Live reference</span><span>{reference.nodes.filter((node) => node.kind === "directory").length} folders <span className="footer-dot">·</span> {reference.nodes.filter((node) => node.kind === "file").length} files <span className="footer-dot">·</span> feature-layered v1</span></>}
  >
    <div className="explorer-heading"><div><span className="section-label">PROJECT FILES</span><span className="entry-count">{reference.nodes.length}</span></div><div className="explorer-actions"><Tooltip content="Expand all folders"><IconButton size="1" variant="ghost" color="gray" aria-label="Expand all" onClick={() => setCollapsed(new Set())}><ChevronDownIcon /></IconButton></Tooltip><Tooltip content="Collapse all folders"><IconButton size="1" variant="ghost" color="gray" aria-label="Collapse all" onClick={() => setCollapsed(new Set(reference.nodes.map((node) => node.path)))}><ChevronRightIcon /></IconButton></Tooltip></div></div>
    {tree.length ? <ReferenceRows nodes={tree} collapsed={collapsed} toggle={toggle} selected={selected.path} select={setSelectedPath} searching={Boolean(search.trim())} /> : <EmptyState title="No matching files or folders">Try a role, a folder name or a rule ID.</EmptyState>}
    <div className="explorer-footnote"><InfoCircledIcon /><span>A reference layout for your next project. Select a node to explore its responsibility.</span></div>
  </AppShell>;
}
