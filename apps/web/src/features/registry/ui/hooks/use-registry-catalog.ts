import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";

import { getRegistryRows } from "@web/features/registry/domain/registry-data.js";
import type { RegistryRow } from "@web/features/registry/domain/registry.types.js";
import { filterRows, matchesCategory, sortRows } from "@web/features/registry/ui/model/registry-catalog.js";
import type { RegistryKind, RegistrySeverity, RegistrySort } from "@web/features/registry/ui/model/registry-catalog.types.js";

const rows = getRegistryRows();
const initialParams = typeof window === "undefined" ? new URLSearchParams() : new URLSearchParams(window.location.search);
const initialRule = initialParams.get("rule") ?? "";
const linkedRow = rows.find((row) => row.code.toLowerCase() === initialRule.toLowerCase());
const firstSortedRow = sortRows(rows, "code")[0];

function validKind(value: string | null): RegistryKind {
  return value === "rule" || value === "project-validation" ? value : "all";
}

function validSeverity(value: string | null): RegistrySeverity {
  return value === "error" || value === "warning" || value === "info" ? value : "all";
}

function findRow(code: string | null): RegistryRow | undefined {
  return rows.find((row) => row.code.toLowerCase() === code?.toLowerCase());
}

function readCatalogUrl() {
  const params = new URLSearchParams(window.location.search);
  const rule = findRow(params.get("rule"));
  return {
    // An explicit empty q means the selected rule is not also a search filter.
    query: params.has("q") ? params.get("q") ?? "" : rule?.code ?? "",
    category: categoriesFromUrl(params.get("category")),
    packagesOnly: params.get("packages") === "true",
    kind: validKind(params.get("kind")),
    severity: validSeverity(params.get("severity")),
    sortBy: params.get("sort") === "name" || params.get("sort") === "severity" ? params.get("sort") as RegistrySort : "code" as RegistrySort,
    selectedId: rule?.id ?? firstSortedRow?.id ?? "",
  };
}

function categoriesFromUrl(value: string | null): string {
  return value && rows.some((row) => matchesCategory(row, value)) ? value : "";
}

function catalogUrl(state: {
  query: string;
  category: string;
  packagesOnly: boolean;
  kind: RegistryKind;
  severity: RegistrySeverity;
  sortBy: RegistrySort;
  selectedRow: RegistryRow | null;
}): string {
  const params = new URLSearchParams(window.location.search);
  const values: Record<string, string> = {
    rule: state.selectedRow?.code ?? "",
    q: state.query,
    category: state.category,
    packages: state.packagesOnly ? "true" : "",
    kind: state.kind === "all" ? "" : state.kind,
    severity: state.severity === "all" ? "" : state.severity,
    sort: state.sortBy === "code" ? "" : state.sortBy,
  };
  for (const [key, value] of Object.entries(values)) {
    if (key === "q" || value) params.set(key, value);
    else params.delete(key);
  }
  const query = params.toString();
  return `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`;
}

interface RegistryCatalogState {
  rows: RegistryRow[];
  linkedRow: RegistryRow | undefined;
  query: string;
  setQuery: (value: string) => void;
  category: string;
  setCategory: (value: string) => void;
  packagesOnly: boolean;
  setPackagesOnly: (value: boolean) => void;
  kind: RegistryKind;
  setKind: (value: RegistryKind) => void;
  severity: RegistrySeverity;
  setSeverity: (value: RegistrySeverity) => void;
  sortBy: RegistrySort;
  setSortBy: (value: RegistrySort) => void;
  filteredRows: RegistryRow[];
  effectiveSelectedId: string;
  setSelectedId: (value: string) => void;
  selectedRow: RegistryRow | null;
  resetFilters: () => void;
  shareUrl: string;
}

export function useRegistryCatalog(): RegistryCatalogState {
  const [initial] = useState(readCatalogUrl);
  const [query, setQuery] = useState(initial.query);
  const [category, setCategory] = useState(initial.category);
  const [packagesOnly, setPackagesOnly] = useState(initial.packagesOnly);
  const [kind, setKind] = useState<RegistryKind>(initial.kind);
  const [severity, setSeverity] = useState<RegistrySeverity>(initial.severity);
  const [sortBy, setSortBy] = useState<RegistrySort>(initial.sortBy);
  const [selectedId, setSelectedId] = useState(initial.selectedId);
  const deferredQuery = useDeferredValue(query);
  const filteredRows = useMemo(() => filterRows(rows, deferredQuery, category, packagesOnly, sortBy, kind, severity), [category, deferredQuery, kind, packagesOnly, severity, sortBy]);
  const effectiveSelectedId = filteredRows.some((row) => row.id === selectedId) ? selectedId : filteredRows[0]?.id ?? "";
  const selectedRow = filteredRows.find((row) => row.id === effectiveSelectedId) ?? null;

  const shareUrl = new URL(catalogUrl({ query, category, packagesOnly, kind, severity, sortBy, selectedRow }), window.location.origin).href;
  useEffect(() => {
    if (window.location.href !== shareUrl) window.history.replaceState(window.history.state, "", shareUrl);
  }, [shareUrl]);

  useEffect(() => {
    const restoreFromHistory = (): void => {
      const state = readCatalogUrl();
      setQuery(state.query);
      setCategory(state.category);
      setPackagesOnly(state.packagesOnly);
      setKind(state.kind);
      setSeverity(state.severity);
      setSortBy(state.sortBy);
      setSelectedId(state.selectedId);
    };
    window.addEventListener("popstate", restoreFromHistory);
    return () => window.removeEventListener("popstate", restoreFromHistory);
  }, []);

  const selectRow = useCallback((id: string): void => {
    const row = rows.find((entry) => entry.id === id);
    const currentRow = findRow(new URLSearchParams(window.location.search).get("rule"));
    if (row && row.id !== currentRow?.id) {
      const params = new URLSearchParams(window.location.search);
      params.set("rule", row.code);
      const url = `${window.location.pathname}?${params.toString()}${window.location.hash}`;
      window.history.pushState(window.history.state, "", url);
    }
    setSelectedId(id);
  }, []);
  const resetFilters = () => {
    setQuery("");
    setCategory("");
    setPackagesOnly(false);
    setKind("all");
    setSeverity("all");
    setSortBy("code");
  };
  return {
    rows,
    linkedRow,
    query,
    setQuery,
    category,
    setCategory,
    packagesOnly,
    setPackagesOnly,
    kind,
    setKind,
    severity,
    setSeverity,
    sortBy,
    setSortBy,
    filteredRows,
    effectiveSelectedId,
    setSelectedId: selectRow,
    selectedRow,
    resetFilters,
    shareUrl,
  };
}
