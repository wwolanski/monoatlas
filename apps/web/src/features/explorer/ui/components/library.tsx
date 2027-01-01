import { DropdownMenu, IconButton } from "@radix-ui/themes";
import { ChevronRight, Check, Copy, FolderGit2, Settings } from "lucide-react";
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactElement } from "react";

import { workspacePresentation } from "@web/shared/ui/architecture/model/workspace-presentation.js";
import { Row, SearchBox, Toggle } from "@web/shared/ui/components/controls.js";
import { navigateListButtons } from "@web/shared/ui/components/list-keyboard.js";
import { GroupDot, RuleBadge } from "@web/shared/ui/components/rule-badge.js";
import { SidebarHeading } from "@web/shared/ui/components/sidebar-heading.js";
import { useWorkspaceSearch } from "@web/shared/ui/components/use-workspace-search.js";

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
  return <span className={styles.workspaces} role="img" aria-label={targets.length ? `Possible profiles: ${targets.map((target) => workspaceIcons[target].label).join(", ")}` : "Profile qualification unavailable"}>
    {targets.map((target) => {
    const { label, icon: Icon, tone } = workspaceIcons[target];
    return <span key={target} data-tone={tone} title={label}><Icon aria-hidden="true" /><span>{label}</span></span>;
  })}
    {targets.length === 0 && <span>Profile qualification unavailable</span>}
  </span>;
}

const RuleRow = memo(function RuleRow({ rule, selected, showWorkspaces, select }: {
  rule: ReturnType<typeof matchingRules>[number];
  selected: boolean;
  showWorkspaces: boolean;
  select: (code: string) => void;
}): ReactElement {
  return <div role="listitem">
    <Row selected={selected} onClick={() => select(rule.code)}>
      <span className="rule-reference"><RuleBadge code={rule.code} /><span>{rule.summary}<small>{rule.group}</small></span></span>
      {showWorkspaces && <Applicability targets={ruleTargets(rule)} />}
    </Row>
  </div>;
});

function initialGroup(category: string): string {
  return category.split("/")[0] || "architecture";
}

export function Library({ nodes, locations }: { locations?: ReadonlyMap<string, ReadonlySet<string>>; nodes: readonly ArchitectureReferenceNode[] }): ReactElement {
  const [filters, setFilters] = useState(() => readLibraryFilters(location.search));
  const [copied, setCopied] = useState({ link: "", message: "" });
  const results = useRef<HTMLElement>(null);
  useWorkspaceSearch(() => results.current?.querySelector("input")?.focus());
  const [expanded, setExpanded] = useState(() => initialGroup(filters.category.id));
  const found = useMemo(() => matchingRules(filters), [filters]);
  // Paint the first viewport before reconciling hundreds of offscreen rule icons.
  const fullList = useDeferredValue(true, false);
  const selected = found.find((rule) => rule.code === filters.code) ?? found[0];
  const { query, category, kind, severity, showWorkspaces, hiddenTargets, sort } = filters;
  const url = libraryUrl(new URL(location.href), { ...filters, code: selected?.code ?? "" }).href;

  const copyStatus = copied.link === url ? copied.message : "";
  const filter = (patch: Partial<typeof filters>) => setFilters({ ...filters, code: "", ...patch });
  const select = useCallback((code: string) => {
    if (selected?.code === code) return;
    history.pushState(null, "", libraryUrl(new URL(location.href), { ...filters, code }));
    setFilters({ ...filters, code });
  }, [filters, selected]);

  useEffect(() => {
    if (location.href !== url) history.replaceState(history.state, "", url);
    results.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
  }, [url]);

  useEffect(() => {
    function restore() {
      const next = readLibraryFilters(location.search);
      setFilters(next);
      setExpanded(initialGroup(next.category.id));
    }
    function shortcut(event: KeyboardEvent) {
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

  const categoryButton = (item: typeof allRules) => <button type="button" key={item.id} aria-pressed={category.id === item.id}
    onClick={() => {
      if ("groups" in item) setExpanded(item.id);
      filter({ category: item });
    }}><GroupDot id={item.id.split("/").at(-1)!} />{item.label}<span className="count">{item.count}</span></button>;

  return <main className="library">
    <aside className="categories" aria-label="Rule groups"><SidebarHeading page="rules" />
      <div><nav aria-label="Filter rules by category" onKeyDown={navigateListButtons}>
        {categoryButton(allRules)}
        {categories.map((item) => {
          const open = expanded === item.id;
          const groupId = "subgroups-" + item.id;
          return <div key={item.id}>
            <div className={styles.category}>
              {categoryButton(item)}
              {item.groups.length > 0 && <button type="button" aria-label={`${open ? "Collapse" : "Expand"} ${item.label}`}
                aria-controls={groupId} aria-expanded={open} onClick={() => setExpanded(open ? "" : item.id)}>
                <ChevronRight aria-hidden="true" />
              </button>}
            </div>
            {item.groups.length > 0 && <div className={styles.disclosure} id={groupId} inert={!open} role="group" aria-label={item.label + " subcategories"}>
              <div><div className={styles.subgroups}>
                {item.groups.map(categoryButton)}
              </div></div>
            </div>}
          </div>;
        })}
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
        {(fullList || filters.code ? found : found.slice(0, 32)).map((rule) =>
          <RuleRow key={rule.code} rule={rule} selected={selected === rule} showWorkspaces={showWorkspaces} select={select} />)}
      </div>
      {!found.length && <p>No rules match these filters. Reset the filters to see all rules.</p>}
    </section>
    <RuleInspector nodes={nodes} targets={selected && locations?.get(selected.code)} key={selected?.code} code={selected?.code} />
  </main>;
}
