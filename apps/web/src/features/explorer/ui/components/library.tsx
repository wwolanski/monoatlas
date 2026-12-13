import { DropdownMenu, IconButton } from "@radix-ui/themes";
import { BookOpen, Check, Copy, FolderGit2, Settings } from "lucide-react";
import { useEffect, useRef, useState, type ReactElement } from "react";

import { workspacePresentation } from "@web/shared/ui/architecture/model/workspace-presentation.js";
import { Row, SearchBox, Toggle } from "@web/shared/ui/components/controls.js";
import { navigateListButtons } from "@web/shared/ui/components/list-keyboard.js";
import { GroupDot, RuleBadge } from "@web/shared/ui/components/rule-badge.js";

import { RuleInspector } from "@web/features/explorer/ui/components/rule-inspector.js";
import styles from "@web/features/explorer/ui/components/rules.module.css";
import { allRules, applicabilityTargets, categories, libraryUrl, matchingRules, readLibraryFilters, ruleTargets } from "@web/features/explorer/ui/model/library.js";

import type { ArchitectureReferenceNode } from "@monoatlas/analyzer/architecture";

const workspaceIcons = {
  client: { label: "Client", ...workspacePresentation["react-client"] },
  server: { label: "Server", ...workspacePresentation["node-server"] },
  package: { label: "Packages", ...workspacePresentation.package },
  repository: { label: "Repository only", icon: FolderGit2, tone: "slate" },
} as const;

type Target = keyof typeof workspaceIcons;

function Applicability({ targets }: { targets: readonly Target[] }): ReactElement {
  return <span className={styles.workspaces} aria-label={targets.length ? `Possible profiles: ${targets.map((target) => workspaceIcons[target].label).join(", ")}` : "Profile qualification unavailable"}>
    {targets.map((target) => {
    const { label, icon: Icon, tone } = workspaceIcons[target];
    return <span key={target} data-tone={tone} title={label}><Icon aria-hidden="true" /><span>{label}</span></span>;
  })}
    {targets.length === 0 && <span>Profile qualification unavailable</span>}
  </span>;
}

export function Library({ nodes, locations }: { locations?: ReadonlyMap<string, ReadonlySet<string>>; nodes: readonly ArchitectureReferenceNode[] }): ReactElement {
  const [filters, setFilters] = useState(() => readLibraryFilters(location.search));
  const [copied, setCopied] = useState({ link: "", message: "" });
  const results = useRef<HTMLElement>(null);
  const found = matchingRules(filters);
  const selected = found.find((rule) => rule.code === filters.code) ?? found[0];
  const { query, category, kind, severity, showWorkspaces, hiddenTargets, sort } = filters;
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
        <div className={styles.applicability}>
          <label title="Show and filter rules by where they can apply, regardless of the current configuration">
            <Toggle label="Show applicability" checked={showWorkspaces}
              onChange={(value) => setFilters({ ...filters, showWorkspaces: value })} />
            Show applicability
          </label>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger>
              <IconButton size="1" variant="ghost" color="gray" disabled={!showWorkspaces}
                aria-label="Filter by applicability" title="Filter by applicability"><Settings size={15} /></IconButton>
            </DropdownMenu.Trigger>
            <DropdownMenu.Content size="1" variant="soft" align="start">
              <DropdownMenu.Label>Show rules for</DropdownMenu.Label>
              {applicabilityTargets.map((target) => {
                const { label, icon: Icon, tone } = workspaceIcons[target];
                return <DropdownMenu.CheckboxItem key={target} checked={!hiddenTargets.includes(target)}
                  onSelect={(event) => event.preventDefault()}
                  onCheckedChange={(checked) => setFilters({ ...filters, hiddenTargets: checked
                    ? hiddenTargets.filter((entry) => entry !== target) : [...hiddenTargets, target] })}>
                  <Icon aria-hidden="true" size={15} data-tone={tone} color="var(--accent)" />{label}
                </DropdownMenu.CheckboxItem>;
              })}
            </DropdownMenu.Content>
          </DropdownMenu.Root>
        </div>
        <label>Sort <select aria-label="Sort rules" value={sort} onChange={(event) => filter({ sort: event.target.value })}>
          <option value="code">Rule ID</option><option value="name">Name</option><option value="severity">Severity</option></select></label>
        <button type="button" onClick={() => setFilters(readLibraryFilters(""))}>Reset</button>
      </div>
      <div className="library-rows" role="list" aria-label="Rules catalog" onKeyDown={navigateListButtons}>
        {found.map((rule) => <div role="listitem" key={rule.code}>
          <Row selected={selected?.code === rule.code} onClick={() => select(rule.code)}>
            <span className="rule-reference"><RuleBadge code={rule.code} /><span>{rule.summary}<small>{rule.group}</small></span></span>
            {showWorkspaces && <Applicability targets={ruleTargets(rule)} />}
          </Row>
        </div>)}
      </div>
      {!found.length && <p>No rules match these filters. Reset the filters to see all rules.</p>}
    </section>
    <RuleInspector nodes={nodes} targets={selected && locations?.get(selected.code)} key={selected?.code} code={selected?.code} />
  </main>;
}
