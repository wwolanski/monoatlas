import { MagnifyingGlassIcon, ResetIcon } from "@radix-ui/react-icons";
import {
  Badge,
  Button,
  Checkbox,
  Code,
  Separator,
  Tabs,
  Text,
  TextField,
} from "@radix-ui/themes";
import { useMemo, useState, type ReactElement } from "react";

import { AppShell, EmptyState, FieldSelect, PanelHeading, StatusBadge } from "@web/components.js";
import { getRegistryRows } from "@web/registry-data.js";

import type { RegistryRow } from "@web/registry.types.js";
import "#src/web/registry.css";

type RegistrySort = "code" | "name" | "severity";
type RuleSeverity = "error" | "warning" | "info";
type RegistryColor = "orange" | "blue" | "yellow" | "violet" | "green" | "cyan" | "crimson" | "pink" | "indigo" | "gray" | "iris" | "red" | "amber";
interface RegistryCategory {
  id: string;
  label: string;
  order: number;
}

const rows: RegistryRow[] = getRegistryRows();
const categoryCounts = rows.reduce<Map<string, number>>((counts, row) => {
  counts.set(row.directory, (counts.get(row.directory) ?? 0) + 1);
  return counts;
}, new Map());
const categories: RegistryCategory[] = [...new Map(rows.map((row): [string, RegistryCategory] => [row.directory, {
  id: row.directory,
  label: row.directoryLabel,
  order: row.directoryOrder,
}])).values()].sort((a, b) => a.order - b.order);
const SEVERITY_RANK: Record<RuleSeverity, number> = { error: 0, warning: 1, info: 2 };
const CATEGORY_COLORS: Record<string, RegistryColor> = {
  architecture: "orange",
  project: "blue",
  quality: "yellow",
  "relative-imports": "violet",
  types: "green",
  typescript: "cyan",
  tests: "crimson",
};
const RULE_COLORS: Record<string, RegistryColor> = { DEAD: "pink", DEPS: "blue", TYPECHECK: "indigo" };

function ruleColor(row: RegistryRow): RegistryColor {
  return RULE_COLORS[row.prefix] ?? CATEGORY_COLORS[row.directory] ?? "gray";
}

function CategoryBadge({ row }: { row: RegistryRow }) {
  return <Badge size="1" variant="soft" color={CATEGORY_COLORS[row.directory] ?? "gray"} className="registry-card-category">{row.category}</Badge>;
}

function readLinkedRule(): string {
  if (typeof window === "undefined") return "";
  return new URLSearchParams(window.location.search).get("rule") ?? "";
}

const linkedRule = readLinkedRule();
const linkedRow = rows.find((row) => row.code.toLowerCase() === linkedRule.toLowerCase());
const firstSortedRow = sortRows(rows, "code")[0];

function sortRows(source: readonly RegistryRow[], sortBy: RegistrySort): RegistryRow[] {
  return [...source].sort((a, b) => {
    if (sortBy === "name") return a.displayName.localeCompare(b.displayName) || a.code.localeCompare(b.code);
    if (sortBy === "severity") {
      const rankA = SEVERITY_RANK[a.configuration.defaults.severity] ?? 3;
      const rankB = SEVERITY_RANK[b.configuration.defaults.severity] ?? 3;
      return rankA - rankB || a.code.localeCompare(b.code);
    }
    return a.code.localeCompare(b.code);
  });
}

function RuleTags({ row }: { row: RegistryRow }) {
  return (
    <span className="registry-tags">
      <CategoryBadge row={row} />
      {row.packageRule ? <Badge size="1" variant="soft" color="iris">Packages</Badge> : null}
      {row.capability ? <Badge size="1" variant="outline">{row.capability}</Badge> : null}
    </span>
  );
}

function SeverityBadge({ severity }: { severity: RuleSeverity }) {
  const colors: Record<RuleSeverity, RegistryColor> = { error: "red", warning: "amber", info: "blue" };
  return <Badge size="1" variant="soft" color={colors[severity] ?? "gray"}>{severity}</Badge>;
}

function ValueList({ label, values, code = false }: { label: string; values: readonly string[]; code?: boolean }) {
  if (!values?.length) return null;
  return (
    <div className="registry-detail-block">
      <Text as="div" size="1" weight="bold" className="section-label">{label}</Text>
      <ul className="registry-value-list">
        {values.map((value, index) => (
          <li key={`${label}-${index}`}>{code ? <Code size="1" className="registry-breakable">{value}</Code> : value}</li>
        ))}
      </ul>
    </div>
  );
}

function SchemaValue({ schema }: { schema: RegistryRow["configuration"]["options"][string] }) {
  if (Object.hasOwn(schema, "default")) return <Code size="1">{JSON.stringify(schema.default)}</Code>;
  if (schema["x-defaultFrom"]) return <span>From <Code size="1">{schema["x-defaultFrom"]}</Code></span>;
  return <Text size="1" color="gray">No default</Text>;
}

function ConfigurationDetails({ row }: { row: RegistryRow }) {
  const { path, defaults, options, inputs, examples } = row.configuration;
  const optionEntries = Object.entries(options ?? {});
  return (
    <div className="registry-configuration">
      <div className="registry-config-path">
        <Text as="div" size="1" weight="bold" className="section-label">Rule key</Text>
        <Code size="1" className="registry-breakable">{path}</Code>
      </div>
      <div className="registry-defaults" aria-label="Default rule settings">
        <div><Text size="1" color="gray">Enabled</Text><strong>{String(defaults.enabled)}</strong></div>
        <div><Text size="1" color="gray">Severity</Text><strong>{defaults.severity}</strong></div>
        <div><Text size="1" color="gray">Exceptions</Text><strong>{defaults.exceptions.length ? defaults.exceptions.join(", ") : "None"}</strong></div>
      </div>

      <section className="registry-detail-block">
        <Text as="div" size="1" weight="bold" className="section-label">Rule options</Text>
        {optionEntries.length ? (
          <div className="registry-options">
            {optionEntries.map(([name, schema]) => (
              <article className="registry-option" key={name}>
                <div className="registry-option-heading"><Code size="1">{name}</Code><SchemaValue schema={schema} /></div>
                <Text as="p" size="1" color="gray">{schema.description ?? "Rule-specific option."}</Text>
                <Text as="p" size="1" color="gray">Type: {schema.type ?? "any"}{schema.enum ? ` · Values: ${schema.enum.join(", ")}` : ""}</Text>
              </article>
            ))}
          </div>
        ) : <Text size="2" color="gray">This rule has no additional options.</Text>}
      </section>

      {inputs.length ? (
        <section className="registry-detail-block">
          <Text as="div" size="1" weight="bold" className="section-label">Other configuration inputs</Text>
          <div className="registry-options">
            {inputs.map((input, index) => (
              <article className="registry-option" key={`${input.path}-${index}`}>
                <div className="registry-option-heading"><Code size="1" className="registry-breakable">{input.path}</Code><Badge size="1" variant="outline">{input.role}</Badge></div>
                <Text as="p" size="1" color="gray">{input.description}</Text>
              </article>
            ))}
          </div>
        </section>
      ) : null}

      {examples.length ? (
        <section className="registry-detail-block">
          <Text as="div" size="1" weight="bold" className="section-label">Configuration examples</Text>
          <div className="registry-options">
            {examples.map((example, index) => (
              <article className="registry-option" key={`${example.description}-${index}`}>
                <Text as="p" size="1">{example.description}</Text>
                <pre className="registry-json"><code>{JSON.stringify(example.config, null, 2)}</code></pre>
              </article>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function RuleInspector({ row }: { row: RegistryRow | null }) {
  if (!row) return <EmptyState title="Select a rule">Choose a rule from the catalog to inspect its guidance and configuration.</EmptyState>;
  const integrations = [...new Set(row.executors.map((executor) => executor.integration))];
  return (
    <div className="registry-inspector-content">
      <div className="registry-inspector-heading">
        <Code size="2" color={ruleColor(row)} className="registry-rule-code">{row.code}</Code>
        <h2>{row.displayName}</h2>
        <Text as="p" size="2" color="gray">{row.summary}</Text>
        <RuleTags row={row} />
      </div>
      <Tabs.Root defaultValue="overview" className="registry-inspector-tabs">
        <Tabs.List aria-label="Rule details">
          <Tabs.Trigger value="overview">Overview</Tabs.Trigger>
          <Tabs.Trigger value="configuration">Configuration</Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="overview" className="registry-tab-content">
          {row.reason ? <section className="registry-detail-block"><Text as="div" size="1" weight="bold" className="section-label">Why this rule exists</Text><Text as="p" size="2">{row.reason}</Text></section> : null}
          {row.details.length ? <ValueList label="Guidance" values={row.details} /> : null}
          {row.fix ? <section className="registry-detail-block"><Text as="div" size="1" weight="bold" className="section-label">Suggested fix</Text><Text as="p" size="2">{row.fix}</Text></section> : null}

          <div className="registry-meta-grid">
            <div><Text as="div" size="1" weight="bold" className="section-label">Certainty</Text><StatusBadge tone={row.certainty}>{row.certainty}</StatusBadge></div>
            <div><Text as="div" size="1" weight="bold" className="section-label">Capability</Text><Text size="2">{row.capability || "—"}</Text></div>
            <div><Text as="div" size="1" weight="bold" className="section-label">Executors</Text><Text size="2">{integrations.length ? integrations.join(", ") : "—"}</Text></div>
          </div>
          <ValueList label="Tags" values={row.tags} />
          <ValueList label="Providers" values={row.executors.map((executor) => executor.provider)} />
          <ValueList label="Lint rules" values={row.rules} code />
          <ValueList label="Source files" values={row.files} code />
        </Tabs.Content>
        <Tabs.Content value="configuration" className="registry-tab-content">
          <ConfigurationDetails row={row} />
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}

export default function RegistryPage(): ReactElement {
  const [query, setQuery] = useState(linkedRow ? linkedRow.code : "");
  const [category, setCategory] = useState("");
  const [packagesOnly, setPackagesOnly] = useState(false);
  const [sortBy, setSortBy] = useState<RegistrySort>("code");
  const [selectedId, setSelectedId] = useState(linkedRow?.id ?? firstSortedRow?.id ?? "");

  const filteredRows = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return sortRows(rows.filter((row) => {
      if (category && row.directory !== category) return false;
      if (packagesOnly && !row.packageRule) return false;
      if (!needle) return true;
      return [row.code, row.name, row.displayName, row.summary, row.category, row.capability,
        row.certainty, ...row.tags, ...row.rules, ...row.files, ...row.executors.map((executor) => executor.provider)]
        .some((value) => String(value).toLocaleLowerCase().includes(needle));
    }), sortBy);
  }, [category, packagesOnly, query, sortBy]);
  const effectiveSelectedId = filteredRows.some((row) => row.id === selectedId)
    ? selectedId
    : filteredRows[0]?.id ?? "";
  const selectedRow = filteredRows.find((row) => row.id === effectiveSelectedId) ?? null;

  function resetFilters() {
    setQuery("");
    setCategory("");
    setPackagesOnly(false);
    setSortBy("code");
  }

  const sidebar = (
    <div className="registry-sidebar">
      <PanelHeading eyebrow="Catalog" title="Rule filters">
      </PanelHeading>
      <Text size="1" color="gray" className="registry-sidebar-intro">Narrow the catalog by category or package scope.</Text>
      <div className="registry-sidebar-section">
        <Text as="div" size="1" weight="bold" className="section-label">Categories</Text>
        <nav className="registry-category-list" aria-label="Filter rules by category">
          <button type="button" className={`registry-category${category === "" ? " is-active" : ""}`} aria-pressed={category === ""} onClick={() => setCategory("")}>
            <span>All categories</span><span className="registry-category-count">{rows.length}</span>
          </button>
          {categories.map((item) => (
            <button type="button" className={`registry-category${category === item.id ? " is-active" : ""}`} aria-pressed={category === item.id} key={item.id} onClick={() => setCategory(item.id)}>
              <span className="registry-category-label"><span className="registry-category-dot" style={{ backgroundColor: `var(--${CATEGORY_COLORS[item.id] ?? "gray"}-9)` }} aria-hidden="true" />{item.label}</span><span className="registry-category-count">{categoryCounts.get(item.id)}</span>
            </button>
          ))}
        </nav>
      </div>
      <Separator size="4" />
      <label className="registry-package-filter">
        <Checkbox checked={packagesOnly} onCheckedChange={(checked) => setPackagesOnly(checked === true)} />
        <span><strong>Package rules only</strong><small>Rules that govern package boundaries</small></span>
      </label>
      <details className="registry-package-guide">
        <summary>Package policy guide</summary>
        <div className="registry-package-guide-content">
          <p>Package checks use a <code>flat</code> layout by default. Layer rules apply when a package opts into <code>layered</code>; dependency allowlists can restrict imports between packages. Cross-file type locality is off by default, while local type-file checks still apply.</p>
          <p>Public entrypoints come from <code>package.json#exports</code>. Build outputs map back to source through TypeScript <code>rootDir</code> and <code>outDir</code>; set <code>sourceEntrypoints</code> when that mapping is ambiguous.</p>
          <p>For workspaces, <code>tools.knip.project: auto</code> uses each workspace TypeScript project. Knip entry and project patterns live in <code>.repoatlas/knip.json#workspaces</code>.</p>
          <p>Package rules: <code>ARCH-021–023</code>. Related rules: <code>ARCH-019</code>, <code>TYPE-001</code>, and <code>DEAD-001–003</code>.</p>
        </div>
      </details>
      <Button variant="soft" color="gray" size="2" onClick={resetFilters} className="registry-reset-button"><ResetIcon />Reset filters</Button>
    </div>
  );

  const toolbar = (
    <div className="registry-toolbar">
      <div className="registry-search-wrap">
        <label htmlFor="registry-search" className="registry-visually-hidden">Search rules</label>
        <TextField.Root id="registry-search" type="search" aria-label="Search rules" size="2" placeholder="Search by rule, guidance, file or provider…" value={query} onChange={(event) => setQuery(event.target.value)}>
          <TextField.Slot side="left"><MagnifyingGlassIcon aria-hidden="true" /></TextField.Slot>
        </TextField.Root>
      </div>
      <FieldSelect label="Sort by" value={sortBy} onValueChange={setSortBy} options={[
        { value: "code", label: "Rule code" },
        { value: "name", label: "Name" },
        { value: "severity", label: "Severity" },
      ]} />
    </div>
  );

  const inspector = <RuleInspector row={selectedRow} />;
  const footer = (
    <div className="registry-result-count">
      <Text size="1" color="gray" aria-live="polite">{filteredRows.length} {filteredRows.length === 1 ? "rule" : "rules"}{query ? " matching search" : ""}</Text>
    </div>
  );

  return (
    <AppShell page="rules" sidebar={sidebar} toolbar={toolbar} inspector={inspector} footer={footer}>
      <div className="registry-page">
        <div className="registry-list-heading"><span className="section-label">Rules</span><span>{filteredRows.length} {filteredRows.length === 1 ? "rule" : "rules"}</span></div>
        {linkedRow && query === linkedRow.code ? <div className="registry-linked-filter"><span>Opened from repository structure</span><Code size="1">{linkedRow.code}</Code><Button size="1" variant="ghost" onClick={resetFilters}>Clear search</Button></div> : null}
        <div className="registry-list" role="list" aria-label="Rules catalog">
          {filteredRows.map((row) => (
            <article className={`registry-card${effectiveSelectedId === row.id ? " is-selected" : ""}`} role="listitem" key={row.id}>
              <button type="button" className="registry-card-button" aria-pressed={effectiveSelectedId === row.id} onClick={() => setSelectedId(row.id)}>
                <div className="registry-card-topline"><Code size="1" color={ruleColor(row)} className="registry-rule-code">{row.code}</Code><CategoryBadge row={row} /><SeverityBadge severity={row.configuration.defaults.severity} /></div>
                <div className="registry-card-title"><strong>{row.displayName}</strong><span aria-hidden="true">·</span><p>{row.summary}</p></div>
              </button>
            </article>
          ))}
          {!filteredRows.length ? <EmptyState title="No rules match these filters">Adjust the search or category filters to see catalog entries.</EmptyState> : null}
        </div>
      </div>
    </AppShell>
  );
}
