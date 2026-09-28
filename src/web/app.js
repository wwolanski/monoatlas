import {
  columnFilteringFeature,
  constructTable,
  createCoreRowModel,
  createFilteredRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  filterFn_equalsString,
  globalFilteringFeature,
  rowPaginationFeature,
  rowSortingFeature,
  tableFeatures,
} from "https://esm.sh/@tanstack/table-core@9.2.4?target=es2022";
import { storeReactivityBindings } from "https://esm.sh/@tanstack/table-core@9.2.4/store-reactivity-bindings?target=es2022";

import { getRegistryRows } from "#src/web/registry-data.js";

const rows = getRegistryRows();
const directoryOptions = [
  ...new Map(
    rows.map((row) => [
      row.directory,
      { label: row.directoryLabel, value: row.directory },
    ]),
  ).values(),
];

const CERTAINTY_ICONS = Object.freeze({
  deterministic: "✓",
  "static-approximation": "≈",
  heuristic: "✦",
  "runtime-measurement": "◷",
  "external-state": "↗",
  "semantic-review": "◉",
});

const features = tableFeatures({
  coreReactivityFeature: storeReactivityBindings(),
  columnFilteringFeature,
  globalFilteringFeature,
  rowPaginationFeature,
  rowSortingFeature,
  filteredRowModel: createFilteredRowModel(),
  sortedRowModel: createSortedRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  filterFns: {
    equalsString: filterFn_equalsString,
    packageOnly: (row, columnId, active) => !active || row.getValue(columnId) === true,
  },
});

const columns = [
  { accessorKey: "code", header: "Code" },
  { accessorKey: "displayName", id: "name", header: "Name" },
  {
    accessorKey: "prefix",
    header: "Prefix",
  },
  {
    accessorKey: "directory",
    header: "Directory",
    filterFn: "equalsString",
  },
  { accessorKey: "packageRule", filterFn: "packageOnly" },
  { accessorKey: "summary", header: "Description" },
  { accessorKey: "metadataText", id: "metadata", header: "Capability / certainty" },
  { accessorKey: "executorText", id: "executor", header: "Executor" },
  { accessorKey: "ruleText", id: "rule", header: "Rule" },
  { accessorKey: "fileText", id: "file", header: "File" },
];

const table = constructTable({
  features,
  columns,
  data: rows,
  initialState: {
    sorting: [{ id: "code", desc: false }],
    pagination: { pageIndex: 0, pageSize: 100 },
  },
});

const elements = {
  search: document.querySelector("#registry-search"),
  category: document.querySelector("#category-filter"),
  packageOnly: document.querySelector("#package-only"),
  reset: document.querySelector("#reset-filters"),
  table: document.querySelector("#registry-table"),
  tableHead: document.querySelector("#registry-table-head"),
  tableBody: document.querySelector("#registry-table-body"),
  resultCount: document.querySelector("#result-count"),
  pageLabel: document.querySelector("#page-label"),
  previousPage: document.querySelector("#previous-page"),
  nextPage: document.querySelector("#next-page"),
  pageSize: document.querySelector("#page-size"),
};

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function toClassToken(value) {
  return String(value ?? "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function getPrefixTagClass(prefix) {
  const token = toClassToken(prefix);
  return [
    "arch",
    "import",
    "dead",
    "deps",
    "quality",
    "typecheck",
    "type",
    "typescript",
  ].includes(token)
    ? token
    : "default";
}

function getExecutorTagClass(integration) {
  const token = toClassToken(integration);
  return [
    "eslint-plugin",
    "core-rule",
    "custom-eslint-rule",
    "repository-check",
  ].includes(token)
    ? token
    : "default";
}

function getDisplayColumns() {
  return table
    .getAllLeafColumns()
    .filter((column) => !["prefix", "directory", "packageRule"].includes(column.id));
}

function renderDirectoryOptions() {
  elements.category.innerHTML = [
    '<option value="">All directories</option>',
    ...directoryOptions.map(({ label, value }) =>
      `<option value="${escapeHtml(value)}">${escapeHtml(
        label,
      )} · src/registry/${escapeHtml(value)}</option>`,
    ),
  ].join("");
}

function getSortIndicator(column) {
  const sorted = column.getIsSorted();
  if (sorted === "asc") return " ↑";
  if (sorted === "desc") return " ↓";
  return "";
}

function renderHead() {
  const visibleColumns = getDisplayColumns();
  elements.tableHead.innerHTML = `<tr>${visibleColumns
    .map((column) => {
      const label = column.columnDef.header ?? column.id;
      return `<th scope="col" data-column-id="${escapeHtml(column.id)}">
        <button class="sort-button" type="button" data-sort-column="${escapeHtml(
          column.id,
        )}">
          ${escapeHtml(label)}<span aria-hidden="true">${getSortIndicator(column)}</span>
        </button>
      </th>`;
    })
    .join("")}</tr>`;

  elements.tableHead.querySelectorAll("[data-sort-column]").forEach((button) => {
    const column = table.getColumn(button.dataset.sortColumn);
    button.addEventListener("click", column.getToggleSortingHandler());
  });
}

function renderConfiguration(row) {
  const { path, defaults, options, inputs, examples } = row.configuration;
  const optionRows = Object.entries(options).map(([name, schema]) => {
    const defaultValue = Object.hasOwn(schema, "default")
      ? ` Default: ${JSON.stringify(schema.default)}.`
      : schema["x-defaultFrom"]
        ? ` Default from: ${schema["x-defaultFrom"]}.`
        : "";
    return `<li><code>${escapeHtml(name)}</code> — ${escapeHtml(schema.description ?? "Rule-specific option.")}${escapeHtml(defaultValue)}</li>`;
  });
  const inputRows = inputs.map((input) =>
    `<li><code>${escapeHtml(input.path)}</code> — ${escapeHtml(input.description)} <small>${escapeHtml(input.role)}</small></li>`,
  );
  const exampleRows = examples.map((example) =>
    `<li>${escapeHtml(example.description)}<pre><code>${escapeHtml(JSON.stringify(example.config, null, 2))}</code></pre></li>`,
  );
  return `<details class="configuration-details"><summary>Configuration</summary>
    <p><strong>Rule control:</strong> <code>${escapeHtml(path)}</code></p>
    <p>Defaults: enabled=${escapeHtml(defaults.enabled)}, severity=${escapeHtml(defaults.severity)}, exceptions=[].
      Every rule accepts enabled, severity and repository-relative exception globs.</p>
    ${optionRows.length ? `<strong>Rule options</strong><ul>${optionRows.join("")}</ul>` : `<p>No rule-specific options.${inputRows.length ? " See other inputs below for scope and policy." : ""}</p>`}
    ${inputRows.length ? `<strong>Other inputs</strong><ul>${inputRows.join("")}</ul>` : ""}
    ${exampleRows.length ? `<strong>Examples</strong><ul>${exampleRows.join("")}</ul>` : ""}
  </details>`;
}

function renderDescription(row) {
  const details = [
    row.reason ? `<p><strong>Reason:</strong> ${escapeHtml(row.reason)}</p>` : "",
    row.details.length
      ? `<ul>${row.details.map((detail) => `<li>${escapeHtml(detail)}</li>`).join("")}</ul>`
      : "",
    row.fix ? `<p><strong>Fix:</strong> ${escapeHtml(row.fix)}</p>` : "",
  ].filter(Boolean).join("");

  return `<div class="description-cell">
    <strong>${escapeHtml(row.summary)}</strong>
    ${row.packageRule ? '<span class="scope-label">Package workspace</span>' : ""}
    ${details ? `<details><summary>Reason and fix</summary>${details}</details>` : ""}
    ${renderConfiguration(row)}
  </div>`;
}

function renderExecutors(row) {
  return row.executors.length
    ? row.executors.map((executor) => `<div class="executor-item">
        <span class="executor-tag executor-tag-${getExecutorTagClass(executor.integration)}">
          <span class="tag-dot" aria-hidden="true"></span>
          <span>${escapeHtml(executor.integration)}</span>
        </span>
        <code>${escapeHtml(executor.provider)}</code>
      </div>`).join("")
    : "—";
}

function renderCertainty(certainty) {
  const value = String(certainty ?? "");
  const icon = CERTAINTY_ICONS[value] ?? "•";
  return `<small class="certainty-value certainty-${toClassToken(value)}">
    <span class="certainty-icon" aria-hidden="true">${icon}</span>
    <span class="certainty-text">${escapeHtml(value)}</span>
  </small>`;
}

function renderCell(row, columnId) {
  switch (columnId) {
    case "code":
      return `<code class="code-tag code-tag-${getPrefixTagClass(row.prefix)}">${escapeHtml(
        row.code,
      )}</code>`;
    case "name":
      return `<div class="name-cell"><strong>${escapeHtml(
        row.displayName,
      )}</strong><small>${escapeHtml(row.name)}</small></div>`;
    case "prefix":
      return `<span class="category-tag category-tag-${getPrefixTagClass(row.prefix)}">
        <span class="tag-dot" aria-hidden="true"></span>
        <span>${escapeHtml(row.category)}</span>
      </span><small>${escapeHtml(row.prefix)}</small>`;
    case "summary":
      return renderDescription(row);
    case "metadata":
      return `<div class="name-cell"><code>${escapeHtml(row.capability || "—")}</code>${renderCertainty(row.certainty)}</div>`;
    case "executor":
      return renderExecutors(row);
    case "rule":
      return row.rules.length
        ? row.rules.map((rule) => `<code class="block-code">${escapeHtml(rule)}</code>`).join("")
        : "—";
    case "file":
      return row.files.length
        ? row.files.map((file) => `<code class="block-code path-code">${escapeHtml(file)}</code>`).join("")
        : "—";
    default:
      return escapeHtml(row[columnId]);
  }
}

function renderBody() {
  const visibleColumns = getDisplayColumns();
  const visibleRows = table.getRowModel().rows;
  const groups = new Map();

  visibleRows.forEach((tableRow) => {
    const row = tableRow.original;
    const group = groups.get(row.directory);
    if (group) group.rows.push(tableRow);
    else {
      groups.set(row.directory, {
        directory: row.directory,
        directoryLabel: row.directoryLabel,
        directoryOrder: row.directoryOrder,
        rows: [tableRow],
      });
    }
  });

  elements.tableBody.innerHTML = visibleRows.length
    ? [...groups.values()]
      .sort((left, right) => left.directoryOrder - right.directoryOrder)
      .map((group) => {
        const categoryRow = `<tr class="category-row">
          <th colspan="${visibleColumns.length}" scope="rowgroup">
            <span class="category-heading">${escapeHtml(group.directoryLabel)}</span>
            <code>src/registry/${escapeHtml(group.directory)}</code>
            <span class="category-count">${group.rows.length} ${group.rows.length === 1 ? "rule" : "rules"}</span>
          </th>
        </tr>`;
        const ruleRows = group.rows.map((tableRow) => {
          const row = tableRow.original;
          return `<tr>${visibleColumns
            .map((column) => {
              const label = column.columnDef.header ?? column.id;
              return `<td data-column-id="${escapeHtml(column.id)}" data-label="${escapeHtml(label)}">${renderCell(row, column.id)}</td>`;
            })
            .join("")}</tr>`;
        }).join("");

        return `${categoryRow}${ruleRows}`;
      })
      .join("")
    : `<tr><td class="empty-state" colspan="${visibleColumns.length}">
        No registry entries match the current filters.
      </td></tr>`;
}

function renderFooter() {
  const state = table.store.state;
  const filteredRows = table.getPrePaginatedRowModel().rows.length;
  const pageCount = Math.max(table.getPageCount(), 1);
  const currentPage = (state.pagination?.pageIndex ?? 0) + 1;
  const totalRows = table.getPreFilteredRowModel().rows.length;

  elements.resultCount.textContent = `${filteredRows} of ${totalRows} rules`;
  elements.pageLabel.textContent = `Page ${currentPage} of ${pageCount}`;
  elements.previousPage.disabled = !table.getCanPreviousPage();
  elements.nextPage.disabled = !table.getCanNextPage();
  elements.pageSize.value = String(state.pagination?.pageSize ?? 100);
}

function renderTable() {
  renderHead();
  renderBody();
  renderFooter();
}

elements.search.addEventListener("input", (event) => {
  table.setGlobalFilter(event.target.value);
});

elements.category.addEventListener("change", (event) => {
  table.getColumn("directory").setFilterValue(event.target.value || undefined);
});

elements.packageOnly.addEventListener("change", (event) => {
  table.getColumn("packageRule").setFilterValue(event.target.checked || undefined);
});

elements.reset.addEventListener("click", () => {
  elements.search.value = "";
  elements.category.value = "";
  elements.packageOnly.checked = false;
  table.resetGlobalFilter();
  table.resetColumnFilters();
  table.resetSorting();
  table.resetPagination();
});

elements.previousPage.addEventListener("click", () => table.previousPage());
elements.nextPage.addEventListener("click", () => table.nextPage());
elements.pageSize.addEventListener("change", (event) => {
  table.setPageSize(Number(event.target.value));
});

renderDirectoryOptions();
table.store.subscribe(renderTable);
renderTable();
