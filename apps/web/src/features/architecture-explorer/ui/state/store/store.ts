import type { ArchitectureExplorerTreeView, ArchitectureExplorerUIState } from "@web/features/architecture-explorer/ui/state/store/store.types.js";

import type { ArchitectureReferenceNode } from "@repoatlas/analyzer/architecture";

type ArchitectureExplorerUIAction =
  | { type: "search/changed"; value: string }
  | { type: "view/changed"; value: ArchitectureExplorerTreeView; scope: string }
  | { type: "inspector-tab/changed"; value: string }
  | { type: "selection/changed"; path: string; owner: string }
  | { type: "import-source/toggled"; path: string; scope: string }
  | { type: "import-source/cleared" }
  | { type: "collapse/toggled"; path: string }
  | { type: "collapse/expanded-all" }
  | { type: "collapse/collapsed-all"; paths: readonly string[] }
  | { type: "context/synchronized"; scope: string; importSources: readonly string[] };

export function createArchitectureExplorerUIState(scope: string, nodes: readonly ArchitectureReferenceNode[] = []): ArchitectureExplorerUIState {
  const feature = nodes.find((node) => node.role === "feature");
  return {
    search: "",
    treeView: "project",
    inspectorTab: "overview",
    selectedPath: feature?.path ?? "",
    selectedOwner: feature?.owner ?? "",
    importSource: null,
    collapsed: new Set(nodes.filter((node) => ["repository.app", "repository.shared"].includes(node.nodeId)).map((node) => node.path)),
    scope,
  };
}

export function architectureExplorerUIReducer(
  state: ArchitectureExplorerUIState,
  action: ArchitectureExplorerUIAction,
): ArchitectureExplorerUIState {
  switch (action.type) {
    case "search/changed":
      return state.search === action.value ? state : { ...state, search: action.value };
    case "view/changed":
      if (state.treeView === action.value && state.scope === action.scope && state.importSource === null) return state;
      return { ...state, treeView: action.value, scope: action.scope, importSource: null };
    case "inspector-tab/changed":
      return state.inspectorTab === action.value ? state : { ...state, inspectorTab: action.value };
    case "selection/changed":
      return state.selectedPath === action.path && state.selectedOwner === action.owner
        ? state
        : { ...state, selectedPath: action.path, selectedOwner: action.owner };
    case "import-source/toggled":
      return state.importSource?.path === action.path && state.importSource.scope === action.scope
        ? { ...state, importSource: null }
        : { ...state, importSource: { path: action.path, scope: action.scope } };
    case "import-source/cleared":
      return state.importSource === null ? state : { ...state, importSource: null };
    case "collapse/toggled": {
      const collapsed = new Set(state.collapsed);
      if (collapsed.has(action.path)) collapsed.delete(action.path);
      else collapsed.add(action.path);
      return { ...state, collapsed };
    }
    case "collapse/expanded-all":
      return state.collapsed.size === 0 ? state : { ...state, collapsed: new Set() };
    case "collapse/collapsed-all":
      return { ...state, collapsed: new Set(action.paths) };
    case "context/synchronized": {
      const sourceIsValid = state.importSource !== null && state.importSource.scope === action.scope &&
        action.importSources.includes(state.importSource.path);
      if (state.scope === action.scope && (state.importSource === null || sourceIsValid)) return state;
      return { ...state, scope: action.scope, importSource: sourceIsValid ? state.importSource : null };
    }
  }
}
