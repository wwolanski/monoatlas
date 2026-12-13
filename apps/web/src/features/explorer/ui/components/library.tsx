import { BookOpen, Check, Copy, FolderGit2, Monitor, Package, Server } from "lucide-react";
import { useEffect, useRef, useState, type ReactElement } from "react";

import { Row, SearchBox, Toggle } from "@web/shared/ui/components/controls.js";
import { navigateListButtons } from "@web/shared/ui/components/list-keyboard.js";
import { GroupDot, RuleBadge } from "@web/shared/ui/components/rule-badge.js";

import { RuleInspector } from "@web/features/explorer/ui/components/rule-inspector.js";
import styles from "@web/features/explorer/ui/components/rules.module.css";
import { allRules, categories, libraryUrl, matchingRules, readLibraryFilters } from "@web/features/explorer/ui/model/library.js";

import type { ArchitectureReferenceNode } from "@monoatlas/analyzer/architecture";

const workspaceIcons = {
  client: { label: "Client", Icon: Monitor },
  server: { label: "Server", Icon: Server },
  package: { label: "Packages", Icon: Package },
  repository: { label: "Repository only", Icon: FolderGit2 },
} as const;

function Applicability({ workspaces }: { workspaces: readonly (keyof typeof workspaceIcons)[] }): ReactElement {
  const targets = workspaces.length ? workspaces : ["repository"] as const;
  return <span className={styles.workspaces}>{targets.map((target) => {
    const { label, Icon } = workspaceIcons[target];
    return <span key={target} role="img" aria-label={label} title={label}><Icon aria-hidden="true" /></span>;
  })}</span>;
}

export function Library({ nodes, locations }: { locations?: ReadonlyMap<string, ReadonlySet<string>>; nodes: readonly ArchitectureReferenceNode[] }): ReactElement {
  const [filters, setFilters] = useState(() => readLibraryFilters(location.search));
  const [copied, setCopied] = useState({ link: "", message: "" });
  const results = useRef<HTMLElement>(null);
  const found = matchingRules(filters);
  const selected = found.find((rule) => rule.code === filters.code) ?? found[0];
  const { query, category, kind, severity, showWorkspaces, sort } = filters;
  const url = libraryUrl(new URL(location.href), { ...filters, code: selected?.code ?? "" }).href;

  const copyStatus = copied.link === url ? copied.message : "";
  const filter = (patch: Partial<typeof filters>) => setFilters({ ...filters, code: "", ...patch });
  function select(code: string) {
    if (selected?.code === code) return;
    history.pushState(null, "", libraryUrl(new URL(location.href), { ...filters, code }));
    setFilters({ ...filters, code });
  }

  useEffect(() => {
    if (location.href !== url) history.replaceState(history.state, "", url);
    results.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
  }, [url]);

  useEffect(() => {
    function restore() { setFilters(readLibraryFilters(location.search)); }
    function shortcut(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        results.current?.querySelector("input")?.focus();
      }
      if (event.key === "Escape" && document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
    }
    window.addEventListener("popstate", restore);
    window.addEventListener("keydown", shortcut);
    return () => {
      window.removeEventListener("popstate", restore);
      window.removeEventListener("keydown", shortcut);
    };
  }, []);

  useEffect(() => {
    if (!copyStatus) return;
    const timeout = window.setTimeout(() => setCopied({ link: "", message: "" }), 2200);
    return () => window.clearTimeout(timeout);
  }, [copyStatus]);

  async function share() {
    try { await navigator.clipboard.writeText(url); setCopied({ link: url, message: "Link copied" }); }
    catch { setCopied({ link: url, message: "Copy the address from your browser" }); }
  }

  const categoryButton = (item: typeof allRules) => <button key={item.id} aria-pressed={category.id === item.id}
    onClick={() => filter({ category: item })}><GroupDot id={item.id.split("/").at(-1)!} />{item.label}<span className="count">{item.count}</span></button>;

  return <main className="library">
    <aside className="categories" aria-label="Rule groups"><header className="panel-title"><BookOpen /><h1>Rule library</h1></header>
      <div><nav aria-label="Filter rules by category" onKeyDown={navigateListButtons}>
        {categoryButton(allRules)}
        {categories.map((item) => <div key={item.id}>
          {categoryButton(item)}
          {item.groups.length > 0 && category.id.split("/")[0] === item.id &&
            <div className={styles.subgroups} role="group" aria-label={item.label + " subcategories"}>{item.groups.map(categoryButton)}</div>}
        </div>)}
      </nav></div>
    </aside>
    <section className="library-results" ref={results}>
      <header><h2>{category.label} <span className="badge">{found.length}</span></h2>
        <SearchBox label="Search by topic or rule ID" value={query} onChange={(value) => filter({ query: value })} />
        <button type="button" className="icon-button" aria-label="Copy link" title={copyStatus || "Copy link"} onClick={() => void share()}>
          {copyStatus === "Link copied" ? <Check /> : <Copy />}</button>
        {copyStatus && <span className={styles.copied} role="status">{copyStatus}</span>}
      </header>
      <div className={styles.filters} aria-label="Rule catalog filters">
        <label>Kind <select aria-label="Filter by entry kind" value={kind} onChange={(event) => filter({ kind: event.target.value })}>
          <option value="all">All entries</option><option value="rule">Rules</option><option value="project-validation">Project validation</option></select></label>
        <label>Severity <select aria-label="Filter by severity" value={severity} onChange={(event) => filter({ severity: event.target.value })}>
          <option value="all">All levels</option><option value="error">Error</option><option value="warning">Warning</option><option value="info">Info</option></select></label>
        <label title="Show where each rule can apply, regardless of the current configuration">
          <Toggle label="Show applicability" checked={showWorkspaces}
            onChange={(value) => setFilters({ ...filters, showWorkspaces: value })} />
          Show applicability
        </label>
        <label>Sort <select aria-label="Sort rules" value={sort} onChange={(event) => filter({ sort: event.target.value })}>
          <option value="code">Rule ID</option><option value="name">Name</option><option value="severity">Severity</option></select></label>
        <button type="button" onClick={() => setFilters(readLibraryFilters(""))}>Reset</button>
      </div>
      <div className="library-rows" role="list" aria-label="Rules catalog" onKeyDown={navigateListButtons}>
        {found.map((rule) => <div role="listitem" key={rule.code}>
          <Row selected={selected?.code === rule.code} onClick={() => select(rule.code)}>
            <span className="rule-reference"><RuleBadge code={rule.code} /><span>{rule.summary}<small>{rule.group}</small></span></span>
            {showWorkspaces && <Applicability workspaces={rule.possibleWorkspaces} />}
          </Row>
        </div>)}
      </div>
      {!found.length && <p>No rules match these filters. Reset the filters to see all rules.</p>}
    </section>
    <RuleInspector nodes={nodes} targets={selected && locations?.get(selected.code)} key={selected?.code} code={selected?.code} />
  </main>;
}
