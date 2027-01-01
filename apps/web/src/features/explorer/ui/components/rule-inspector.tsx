import { getRuleArchitectureMetadata, getRuleInspection } from "@monoatlas/analyzer/architecture";
import { Check, Copy, Lightbulb, ShieldCheck, Wrench } from "lucide-react";
import { useState, type ReactElement } from "react";

import { byCode } from "@web/shared/ui/architecture/model/rule-catalog.js";
import { Badge } from "@web/shared/ui/components/badge.js";
import { IconButton, Row, Sections, TabPanel } from "@web/shared/ui/components/controls.js";
import { RuleBadge } from "@web/shared/ui/components/rule-badge.js";
import { StructureIcon } from "@web/shared/ui/components/structure-icon.js";
import { keyedEntries } from "@web/shared/ui/keyed-entries.js";
import { navigate } from "@web/shared/ui/navigation.js";
import { webRoutes } from "@web/shared/ui/routes.js";

import type { ArchitectureReferenceNode } from "@monoatlas/analyzer/architecture";

type Inspection = ReturnType<typeof getRuleInspection>;

function Template({ text }: { text: string }) {
  return <p>{keyedEntries(text.split(/({{[^}]+}})/g)).map(({ item, key }) =>
    item.startsWith("{{") ? <code className="placeholder" key={key}>{item}</code> : item
  )}</p>;
}

const profileLabels = { client: "Client", server: "Server", package: "Packages", repository: "Repository" } as const;

function CatalogCoverage({ code }: { code: string }) {
  const entry = byCode.get(code);
  if (!entry) return <p>Global profile qualification is unavailable for this rule.</p>;
  const profiles = [...new Set(entry.targets.flatMap(({ profiles }) => profiles))];
  return <Sections sections={[
    { title: "Possible profiles", content: profiles.length
      ? <p>{profiles.map((profile) => profileLabels[profile]).join(", ")}</p>
      : <p>No implementation profile is currently qualified.</p> },
    { title: "Required checks and recognition limits", content: entry.targets.length
      ? entry.targets.map((target) => <div key={`${target.provider}:${target.integration}:${target.rule}:${target.element}`}>
        <p><code>{target.element}</code> · {target.profiles.map((profile) => profileLabels[profile]).join(", ")}</p>
        <p>{target.provider}/{target.integration} · <code>{target.rule}</code></p>
        <p>{target.recognition}</p>
      </div>)
      : <p>No check implementation is mapped to an architecture element.</p> },
    ...(entry.relatedRules.length ? [{ title: "Related requirements", content: <p>{entry.relatedRules.map((id) => <code key={id}>{id} </code>)}</p> }] : []),
  ]} />;
}

function Guidance({ rule, nodes, targets }: { targets?: ReadonlySet<string>; nodes: readonly ArchitectureReferenceNode[]; rule: Inspection["rule"] }) {
  const locations = nodes.filter((node) => targets?.has(node.path) || node.rules.includes(rule.id));
  const inspect = (path: string) => navigate(webRoutes.structure + "?path=" + encodeURIComponent(path));
  return <>
    <h3><Lightbulb />Reason</h3><Template text={rule.reason} />
    {rule.details.length > 0 && <><h3>Guidance</h3>{rule.details.map((text) => <Template key={text} text={text} />)}</>}
    <div className="repair"><h3><Wrench />How to fix</h3><Template text={rule.fix} /></div>
    <h3>Global qualification</h3><CatalogCoverage code={rule.id} />
    {rule.message.includes("{{") && <small>The checker fills in the highlighted placeholders using your code.</small>}
    <Sections sections={[{ title: "Locations in this project (" + locations.length + ")", content: locations.length ?
      locations.map((node) => <Row key={node.path} onClick={() => inspect(node.path)}>
        <StructureIcon node={node} /><code>{node.path}</code></Row>) :
      <p>No generated project path links directly to this rule. This does not indicate that the project passes; use project applications and analysis evidence to determine its scope.</p> }]} />
  </>;
}

function Controls({ configuration }: { configuration: Inspection["configuration"] }) {
  const { path, options, inputs, defaults, examples, providerOptions } = configuration;
  return <>
    <h3>Rule key</h3><code>{path}</code>
    <h3>Default settings</h3>
    <dl><dt>Enabled</dt><dd>{defaults.enabled ? "Yes" : "No"}</dd>
      <dt>Severity</dt><dd>{defaults.severity}</dd>
      <dt>Exceptions</dt><dd>{defaults.exceptions.join(", ") || "None"}</dd></dl>
    <h3>Rule options</h3>
    {!options.supported && <p>No rule-specific options.</p>}
    {Object.entries(options.schema.properties ?? {}).map(([key, schema]) => <div key={key} className="rule-option">
      <code>{key}</code><p>{schema.description}</p>
      <small>{[schema.type, schema.enum?.join(", "), Object.hasOwn(schema, "default") ? "Default " + JSON.stringify(schema.default) :
        schema["x-defaultFrom"] && "From " + schema["x-defaultFrom"]].filter(Boolean).join(" · ")}</small></div>)}
    <Sections sections={[
      { title: "Other configuration inputs (" + inputs.length + ")", content: inputs.length ? inputs.map((input) =>
        <div key={input.path + input.role}><code>{input.path}</code> <Badge>{input.role}</Badge><p>{input.description}</p></div>) : <p>No other inputs.</p> },
      { title: "Provider options", content: <p>{providerOptions.reason}</p> },
      ...examples.map((example) => ({ title: example.description, content: <pre>{JSON.stringify(example.config, null, 2)}</pre> })),
    ]} />
  </>;
}

function Technical({ rule }: { rule: Inspection["rule"] }) {
  const metadata = getRuleArchitectureMetadata(rule.id);
  const inspectionUrl = (form: "workspace" | "provider", providerRule?: string) => {
    const query = new URLSearchParams({ command: "inspect-rule", form });
    if (providerRule) query.set("--provider-rule", providerRule);
    return `${webRoutes.operations}?${query.toString()}`;
  };
  return <>
    <h3>Inspect with the CLI</h3><code>matlas inspect-rule {rule.id} --format text</code>
    <h3>Inspect with this repository</h3><div className="rule-operation-links">
      <a href={inspectionUrl("workspace")}>Inspect a workspace rule ↗</a>
      {rule.executors.map(({ rule: providerRule }) => <a key={providerRule} href={inspectionUrl("provider", providerRule)}>Inspect {providerRule} ↗</a>)}
    </div>
    <h3>Diagnostic message template</h3><pre>{rule.message}</pre>
    <dl><dt>Category</dt><dd>{rule.category}</dd><dt>Family</dt><dd>{rule.family}</dd>
      <dt>Subject</dt><dd>{rule.subject}</dd><dt>Certainty</dt><dd>{rule.certainty}</dd>
      <dt>Provider</dt><dd>{rule.provider ?? "Unspecified"}</dd><dt>Capability</dt><dd>{rule.capability ?? "Unspecified"}</dd></dl>
    <div className="rule-labels">{rule.tags.map((tag) => <Badge key={tag} variant="pill">{tag}</Badge>)}</div>
    <Sections sections={[
      { title: "Architecture mapping · " + metadata.status, content: <><p>{metadata.reason}</p>
        {metadata.effects.map((effect) => <div key={effect.id}><strong>{effect.label}</strong><p>{effect.description}</p></div>)}</> },
      { title: "Executors (" + rule.executors.length + ")", content: rule.executors.map((executor) =>
        <div key={`${executor.provider}:${executor.integration}:${executor.rule}:${executor.file}`} className="rule-option"><strong>{executor.provider} · {executor.integration}</strong>
          <p>{executor.rule}</p><code>{executor.file}</code></div>) },
      { title: "Parameter schema", content: <pre>{JSON.stringify(rule.parametersSchema, null, 2)}</pre> },
    ]} />
  </>;
}

export function RuleInspector({ code, nodes, targets }: { targets?: ReadonlySet<string>; code?: string; nodes: readonly ArchitectureReferenceNode[] }): ReactElement {
  const [tab, setTab] = useState("overview");
  const [copy, setCopy] = useState("");
  const entry = code ? getRuleInspection(code) : null;
  const copyId = async () => {
    try { await navigator.clipboard.writeText(code!); setCopy("Copied"); }
    catch { setCopy("Select the ID to copy it manually"); }
  };
  return <aside className="rule-inspector" aria-label="Rule inspector">
    <header className="panel-title"><ShieldCheck /><h1>Rule inspector</h1>
      {entry && <IconButton label="Copy rule ID" onClick={() => { void copyId(); }}>{copy === "Copied" ? <Check /> : <Copy />}</IconButton>}
    </header>
    {entry ? <div className="rule-inspection">
      <div className="rule-labels"><RuleBadge code={entry.rule.id} />
        <Badge variant="dot" tone={entry.configuration.defaults.severity === "error" ? "red" : "amber"}>Default severity · {entry.configuration.defaults.severity}</Badge>
        {entry.rule.kind === "project-validation" && <Badge>Project validation</Badge>}
        {copy && <small role="status">{copy}</small>}
      </div>
      <h2>{entry.rule.summary}</h2>
      <TabPanel value={tab} onChange={setTab} items={[
        { key: "overview", label: "Overview", content: <Guidance nodes={nodes} targets={targets} rule={entry.rule} /> },
        { key: "controls", label: "Configuration", content: <Controls configuration={entry.configuration} /> },
        { key: "technical", label: "Technical", content: <Technical rule={entry.rule} /> },
      ]} />
    </div> : <p>Choose a rule to inspect its guidance and settings.</p>}
  </aside>;
}
