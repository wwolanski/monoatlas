import { getRuleInspection } from "@monoatlas/analyzer/architecture";

import { byCode, rules } from "@web/shared/ui/architecture/model/rule-catalog.js";

export const categories = [...new Set(rules.map((rule) => rule.category))].map((id) => {
  const members = rules.filter((rule) => rule.category === id);
  const groups = [...new Map(members.filter((rule) => rule.groupId !== id).map((rule) => [rule.groupId, rule])).values()]
    .sort((a, b) => a.groupOrder - b.groupOrder)
    .map(({ groupId, group }) => ({ id: id + "/" + groupId, label: group, count: members.filter((rule) => rule.groupId === groupId).length }));
  return { id, label: members[0].categoryLabel, count: members.length, groups };
}).sort((a, b) => a.label.localeCompare(b.label));

const filters = categories.flatMap((category) => [category, ...category.groups]);
export const allRules = { id: "", label: "All rules", count: rules.length };

export const applicabilityTargets = ["client", "server", "package", "repository"] as const;
type ApplicabilityTarget = typeof applicabilityTargets[number];

export function ruleTargets(rule: typeof rules[number]): readonly ApplicabilityTarget[] {
  return [...new Set(rule.targets.flatMap(({ profiles }) => profiles))];
}

interface Filters {
  code: string;
  query: string;
  category: typeof allRules;
  kind: string;
  severity: string;
  showWorkspaces: boolean;
  hiddenTargets: ApplicabilityTarget[];
  sort: string;
}

export function readLibraryFilters(search: string): Filters {
  const params = new URLSearchParams(search);
  const hidden = params.get("hideApplicability")?.split(",");
  const code = byCode.get(params.get("rule")?.toUpperCase() ?? "")?.code ?? "";
  const choice = (key: string, values: string[]) => {
    const value = params.get(key);
    return value && values.includes(value) ? value : values[0];
  };
  return {
    code,
    query: params.get("q") ?? code,
    category: filters.find(({ id }) => id === params.get("category")) ?? allRules,
    kind: choice("kind", ["all", "rule", "project-validation"]),
    severity: choice("severity", ["all", "error", "warning", "info"]),
    showWorkspaces: params.get("workspaces") !== "false",
    hiddenTargets: applicabilityTargets.filter((target) => hidden?.includes(target)),
    sort: choice("sort", ["code", "name", "severity"]),
  };
}

export function libraryUrl(current: URL, state: Filters): URL {
  const url = new URL(current.href);
  url.searchParams.delete("packages");
  const values = { rule: state.code, q: state.query, category: state.category.id, kind: state.kind === "all" ? "" : state.kind,
    severity: state.severity === "all" ? "" : state.severity, workspaces: state.showWorkspaces ? "" : "false",
    hideApplicability: state.hiddenTargets.join(","), sort: state.sort === "code" ? "" : state.sort };
  for (const [key, value] of Object.entries(values)) {
    if (key === "q" || value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  return url;
}

function searchableRules() {
  return rules.map((rule) => {
    const { rule: details } = getRuleInspection(rule.code);
    const text = [rule.code, rule.summary, rule.group, rule.reason, rule.fix, rule.categoryLabel, rule.family, details.subject, details.provider,
      ...details.tags, ...details.executors.map(({ provider, rule: executor }) => provider + " " + executor),
      ...rule.targets.flatMap(({ element, recognition, provider, integration, rule: executor }) => [element, recognition, provider, integration, executor]),
      ...rule.relatedRules].join(" ").toLowerCase();
    return { rule, text };
  });
}
let index: ReturnType<typeof searchableRules> | undefined;
const rank: Record<string, number> = { error: 0, warning: 1, info: 2 };

export function matchingRules({ category, query, kind, severity, showWorkspaces, hiddenTargets, sort }: Filters): typeof rules {
  const terms = query.toLowerCase().trim().split(/\s+/);
  const entries = query.trim() ? (index ??= searchableRules()) : rules.map((rule) => ({ rule, text: "" }));
  return entries.filter(({ rule, text }) => {
    return (!category.id || category.id === rule.category || category.id === rule.category + "/" + rule.groupId)
      && (kind === "all" || rule.kind === kind) && (severity === "all" || rule.severity === severity)
      && (!showWorkspaces || ruleTargets(rule).some((target) => !hiddenTargets.includes(target)))
      && terms.every((term) => text.includes(term));
  }).map(({ rule }) => rule).sort((a, b) =>
    (sort === "name" ? a.summary.localeCompare(b.summary) : sort === "severity" ? rank[a.severity] - rank[b.severity] : 0)
    || a.code.localeCompare(b.code));
}
