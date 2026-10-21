import { useMemo, useState } from "react";

import { getRegistryRows } from "@web/features/registry/domain/registry-data.js";
import type { RegistryRow } from "@web/features/registry/domain/registry.types.js";
import { filterRows, sortRows } from "@web/features/registry/ui/model/registry-catalog.js";
import type { RegistrySort } from "@web/features/registry/ui/model/registry-catalog.types.js";

const rows = getRegistryRows();
const linkedRule = typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("rule") ?? "";
const linkedRow = rows.find((row) => row.code.toLowerCase() === linkedRule.toLowerCase());
const firstSortedRow = sortRows(rows, "code")[0];

interface RegistryCatalogState {
  rows: RegistryRow[];
  linkedRow: RegistryRow | undefined;
  query: string;
  setQuery: (value: string) => void;
  category: string;
  setCategory: (value: string) => void;
  packagesOnly: boolean;
  setPackagesOnly: (value: boolean) => void;
  sortBy: RegistrySort;
  setSortBy: (value: RegistrySort) => void;
  filteredRows: RegistryRow[];
  effectiveSelectedId: string;
  setSelectedId: (value: string) => void;
  selectedRow: RegistryRow | null;
  resetFilters: () => void;
}

export function useRegistryCatalog(): RegistryCatalogState {
  const [query, setQuery] = useState(linkedRow ? linkedRow.code : "");
  const [category, setCategory] = useState("");
  const [packagesOnly, setPackagesOnly] = useState(false);
  const [sortBy, setSortBy] = useState<RegistrySort>("code");
  const [selectedId, setSelectedId] = useState(linkedRow?.id ?? firstSortedRow?.id ?? "");
  const filteredRows = useMemo(() => filterRows(rows, query, category, packagesOnly, sortBy), [category, packagesOnly, query, sortBy]);
  const effectiveSelectedId = filteredRows.some((row) => row.id === selectedId) ? selectedId : filteredRows[0]?.id ?? "";
  const selectedRow = filteredRows.find((row) => row.id === effectiveSelectedId) ?? null;
  const resetFilters = () => {
    setQuery("");
    setCategory("");
    setPackagesOnly(false);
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
    sortBy,
    setSortBy,
    filteredRows,
    effectiveSelectedId,
    setSelectedId,
    selectedRow,
    resetFilters,
  };
}
