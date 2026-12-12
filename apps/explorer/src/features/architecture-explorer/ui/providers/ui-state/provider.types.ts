import type { ArchitectureExplorerTreeView, ArchitectureExplorerUIState } from "@explorer/features/architecture-explorer/ui/state/store/store.types.js";

export interface ArchitectureExplorerUIRuntime {
  state: ArchitectureExplorerUIState;
  actions: {
    setSearch: (value: string) => void;
    setTreeView: (value: ArchitectureExplorerTreeView) => void;
    setInspectorTab: (value: string) => void;
    selectNode: (path: string, owner: string) => void;
    toggleImportSource: (path: string) => void;
    clearImportSource: () => void;
    toggleCollapsed: (path: string) => void;
    expandChildren: (path: string) => void;
    expandAll: () => void;
    collapseAll: (paths: readonly string[]) => void;
  };
}
