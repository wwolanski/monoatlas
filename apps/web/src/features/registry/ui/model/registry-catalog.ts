import type { RegistryRow } from "@web/features/registry/domain/registry.types.js";
import type { RegistrySort } from "@web/features/registry/ui/model/registry-catalog.types.js";
import type { RegistryKind, RegistrySeverity } from "@web/features/registry/ui/model/registry-catalog.types.js";

interface RegistryCategory {
  id: string;
  label: string;
  order: number;
}

const SEVERITY_RANK = { error: 0, warning: 1, info: 2 };
const searchableTextByRow = new WeakMap<RegistryRow, string>();

function searchableText(row: RegistryRow): string {
  const cached = searchableTextByRow.get(row);
  if (cached !== undefined) return cached;
  const value = [row.code, row.name, row.displayName, row.summary, row.category, row.kind, row.family, row.subject, row.capability,
    row.certainty, ...row.tags, ...row.rules, ...row.files, ...row.executors.map((executor) => executor.provider)]
    .join(" ").toLocaleLowerCase();
  searchableTextByRow.set(row, value);
  return value;
}

export function ruleTitle(row: RegistryRow): string {
  if (!row.summary.includes("{{")) return row.summary || row.displayName;
  return row.displayName.includes("{{") ? row.reason || row.code : row.displayName;
}

export function categoriesFromRows(rows: readonly RegistryRow[]): RegistryCategory[] {
  return [...new Map(rows.map((row): [string, RegistryCategory] => [row.directory, {
    id: row.directory,
    label: row.directoryLabel,
    order: row.directoryOrder,
  }])).values()].sort((a, b) => a.order - b.order);
}

export function categoryCountsFromRows(rows: readonly RegistryRow[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.directory, (counts.get(row.directory) ?? 0) + 1);
  return counts;
}

export function catalogCountLabel(rows: readonly RegistryRow[]): string {
  const validations = rows.filter((row) => row.kind === "project-validation").length;
  const rules = rows.length - validations;
  return `${rules} ${rules === 1 ? "rule" : "rules"} · ${validations} ${validations === 1 ? "project validation" : "project validations"}`;
}

export function sortRows(source: readonly RegistryRow[], sortBy: RegistrySort): RegistryRow[] {
  return [...source].sort((a, b) => {
    if (sortBy === "name") return ruleTitle(a).localeCompare(ruleTitle(b)) || a.code.localeCompare(b.code);
    if (sortBy === "severity") {
      const rankA = SEVERITY_RANK[a.configuration.defaults.severity] ?? 3;
      const rankB = SEVERITY_RANK[b.configuration.defaults.severity] ?? 3;
      return rankA - rankB || a.code.localeCompare(b.code);
    }
    return a.code.localeCompare(b.code);
  });
}

export function filterRows(
  rows: readonly RegistryRow[],
  query: string,
  category: string,
  packagesOnly: boolean,
  sortBy: RegistrySort,
  kind: RegistryKind = "all",
  severity: RegistrySeverity = "all",
): RegistryRow[] {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return sortRows(rows.filter((row) => {
    if (category && row.directory !== category) return false;
    if (packagesOnly && !row.packageRule) return false;
    if (kind !== "all" && row.kind !== kind) return false;
    if (severity !== "all" && row.configuration.defaults.severity !== severity) return false;
    if (!terms.length) return true;
    const text = searchableText(row);
    return terms.every((term) => text.includes(term));
  }), sortBy);
}
