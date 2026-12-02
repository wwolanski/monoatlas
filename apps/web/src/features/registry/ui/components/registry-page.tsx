import { ResetIcon } from "@radix-ui/react-icons";
import {
  Button,
  Checkbox,
  Code,
  Separator,
  Text,
} from "@radix-ui/themes";
import { BookOpenCheck } from "lucide-react";
import { type ReactElement } from "react";


import { SearchField, CopyButton, EmptyState, FieldSelect, PanelHeading } from "@web/shared/ui/components/fields.js";
import { navigateListButtons } from "@web/shared/ui/components/list-keyboard.js";
import { WorkspaceHeading } from "@web/shared/ui/components/view-heading.js";

import { CategoryBadge, EntryKindBadge, SeverityBadge } from "@web/features/registry/ui/components/registry-badges.js";
import styles from "@web/features/registry/ui/components/registry-page.module.css";
import { RuleInspector } from "@web/features/registry/ui/components/rule-inspector.js";
import { useRegistryCatalog } from "@web/features/registry/ui/hooks/use-registry-catalog.js";
import { catalogCountLabel, categoriesFromRows, categoryCountsFromRows } from "@web/features/registry/ui/model/registry-catalog.js";
import { CATEGORY_COLORS, ruleColor } from "@web/features/registry/ui/model/registry-colors.js";


import type { WorkspaceSlots } from "@web/shared/ui/workspace-slots.types.js";


export function RegistryFeature({ renderWorkspace }: { renderWorkspace: (slots: WorkspaceSlots) => ReactElement }): ReactElement {
  const { rows, linkedRow, query, setQuery, category, setCategory, packagesOnly, setPackagesOnly,
    kind, setKind, severity, setSeverity, sortBy, setSortBy, filteredRows, effectiveSelectedId, setSelectedId, selectedRow, resetFilters, shareUrl } = useRegistryCatalog();
  const categories = categoriesFromRows(rows);
  const categoryCounts = categoryCountsFromRows(rows);

  const activeFilters = [
    ...(category ? [{ label: categories.find((item) => item.id === category)?.label ?? category, remove: () => setCategory("") }] : []),
    ...(packagesOnly ? [{ label: "Package rules", remove: () => setPackagesOnly(false) }] : []),
    ...(kind !== "all" ? [{ label: kind === "rule" ? "Rules" : "Project validations", remove: () => setKind("all") }] : []),
    ...(severity !== "all" ? [{ label: severity, remove: () => setSeverity("all") }] : []),
  ];

  const sidebar = (
    <div className={styles["registry-sidebar"]}>
      <PanelHeading title="Rule filters" />
      <div className={styles["registry-sidebar-section"]}>
        <Text as="div" size="1" weight="bold" className={styles["registry-section-label"]}>Categories</Text>
        <nav className={styles["registry-category-list"]} aria-label="Filter rules by category">
          <button type="button" className={`${styles["registry-category"]} ${category === "" ? styles["is-active"] : ""}`} aria-pressed={category === ""} onClick={() => setCategory("")}>
            <span>All categories</span><span data-testid="registry-category-count" className={styles["registry-category-count"]}>{rows.length}</span>
          </button>
          {categories.map((item) => (
            <button type="button" className={`${styles["registry-category"]} ${category === item.id ? styles["is-active"] : ""}`} aria-pressed={category === item.id} key={item.id} onClick={() => setCategory(item.id)}>
              <span className={styles["registry-category-label"]}><span className={styles["registry-category-dot"]} style={{ backgroundColor: `var(--${CATEGORY_COLORS[item.id] ?? "gray"}-9)` }} aria-hidden="true" />{item.label}</span><span data-testid="registry-category-count" className={styles["registry-category-count"]}>{categoryCounts.get(item.id)}</span>
            </button>
          ))}
        </nav>
      </div>
      <Separator size="4" />
      <label className={styles["registry-package-filter"]}>
        <Checkbox checked={packagesOnly} onCheckedChange={(checked) => setPackagesOnly(checked === true)} />
        <span><strong>Package rules only</strong><small>Rules that govern package boundaries</small></span>
      </label>
      <div className={styles["registry-facets"]}>
        <FieldSelect label="Entry type" value={kind} onValueChange={setKind} options={[
          { value: "all", label: "All entry types" },
          { value: "rule", label: "Rules" },
          { value: "project-validation", label: "Project validations" },
        ]} />
        <FieldSelect label="Default severity" value={severity} onValueChange={setSeverity} options={[
          { value: "all", label: "Any severity" },
          { value: "error", label: "Error" },
          { value: "warning", label: "Warning" },
          { value: "info", label: "Info" },
        ]} />
      </div>
      <details className={styles["registry-package-guide"]}>
        <summary>Package policy guide</summary>
        <div className={styles["registry-package-guide-content"]}>
          <p>Package checks use a <code>flat</code> layout by default. Layer rules apply when a package opts into <code>layered</code>; dependency allowlists can restrict imports between packages. Cross-file type locality is off by default, while local type-file checks still apply.</p>
          <p>Public entrypoints come from <code>package.json#exports</code>. Build outputs map back to source through TypeScript <code>rootDir</code> and <code>outDir</code>; set <code>sourceEntrypoints</code> when that mapping is ambiguous.</p>
          <p>For workspaces, <code>tools.knip.project: auto</code> uses each workspace TypeScript project. Knip entry and project patterns live in <code>.repoatlas/knip.json#workspaces</code>.</p>
          <p>Package policy rules: <code>BOUNDARY-017–018</code>. Layered packages also use the applicable <code>BOUNDARY</code> checks. Related rules: <code>API-005</code>, <code>TYPE-001</code>, and <code>DEAD-001–003</code>.</p>
        </div>
      </details>
      <Button variant="soft" color="gray" size="2" onClick={resetFilters} className={styles["registry-reset-button"]}><ResetIcon />Reset filters</Button>
    </div>
  );

  const toolbar = (
    <div className={styles["registry-toolbar"]}>
      <div className={styles["registry-search-wrap"]}>
        <SearchField type="search" label="Search rules" placeholder="Search by rule, guidance, file or provider…" value={query} onChange={setQuery} />
      </div>
      <div className={styles["registry-sort"]}><FieldSelect label="Sort by" value={sortBy} onValueChange={setSortBy} options={[
        { value: "code", label: "Rule code" },
        { value: "name", label: "Name" },
        { value: "severity", label: "Severity" },
      ]} /></div>
      {selectedRow ? <div className={styles["registry-copy-link"]}><CopyButton value={shareUrl} label="Copy link" hint="Copy the selected rule and current filters" /></div> : null}
    </div>
  );

  const inspector = <RuleInspector row={selectedRow} />;
  const footer = (
    <div className={styles["registry-result-count"]}>
      <Text size="1" color="gray" aria-live="polite">{catalogCountLabel(filteredRows)}{query ? " matching search" : ""}</Text>
    </div>
  );

  return renderWorkspace({
    styleClassName: styles.registryRoot,
    sidebar,
    toolbar,
    inspector,
    footer,
    children: (
      <div className={styles["registry-page"]}>
        <div className={styles["registry-list-heading"]}><WorkspaceHeading title="Rule catalog" icon={<BookOpenCheck />} tone="teal" description={catalogCountLabel(filteredRows)} /></div>
        {activeFilters.length > 0 && <div className={styles.activeFilters} aria-label="Active filters">
          {activeFilters.map(({ label, remove }) => <button key={label} type="button" aria-label={`Remove filter ${label}`} onClick={remove}>{label}<span aria-hidden="true">×</span></button>)}
        </div>}
        {linkedRow && query === linkedRow.code ? <div className={styles["registry-linked-filter"]}><span>Opened from repository structure</span><Code size="1">{linkedRow.code}</Code><Button size="1" variant="ghost" onClick={resetFilters}>Clear search</Button></div> : null}
        <div className={styles["registry-list"]} role="list" aria-label="Rules catalog" onKeyDown={navigateListButtons}>
          {filteredRows.map((row) => (
            <article className={`${styles["registry-card"]} ${effectiveSelectedId === row.id ? styles["is-selected"] : ""}`} role="listitem" key={row.id}>
              <button type="button" className={styles["registry-card-button"]} aria-pressed={effectiveSelectedId === row.id} tabIndex={effectiveSelectedId === row.id ? 0 : -1} onClick={() => setSelectedId(row.id)}>
                <div className={styles["registry-card-topline"]}><Code size="1" color={ruleColor(row)} className={styles["registry-rule-code"]} data-testid="registry-rule-code">{row.code}</Code><CategoryBadge row={row} /><EntryKindBadge row={row} /><SeverityBadge severity={row.configuration.defaults.severity} /></div>
                <div className={styles["registry-card-title"]}><strong>{row.summary || row.displayName}</strong><p>{row.subject}</p></div>
              </button>
            </article>
          ))}
          {!filteredRows.length ? <div className={styles["registry-empty-state"]}>
            <EmptyState title="No rules match these filters">Try a shorter search or broaden the entry type, severity, or category.</EmptyState>
            <Button size="1" variant="soft" color="gray" onClick={resetFilters}>Clear all filters</Button>
          </div> : null}
        </div>
      </div>
    ),
  });
}
