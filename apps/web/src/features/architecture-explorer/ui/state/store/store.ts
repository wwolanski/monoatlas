import type { ArchitectureExplorerTreeView, ArchitectureExplorerUIState } from "@web/features/architecture-explorer/ui/state/store/store.types.js";

import type { ArchitectureReferenceNode } from "@monoatlas/analyzer/architecture";

type ArchitectureExplorerUIAction =
  | { type: "policy-projection/opened" }
  | { type: "search/changed"; value: string }
  | { type: "view/changed"; value: ArchitectureExplorerTreeView; scope: string }
  | { type: "inspector-tab/changed"; value: string }
  | { type: "selection/revealed"; path?: string; previousRoot?: string; ownerRoots: readonly string[] }
  | { type: "selection/changed"; path: string; owner: string }
  | { type: "import-source/toggled"; path: string; scope: string }
  | { type: "import-source/cleared" }
  | { type: "collapse/toggled"; path: string }
  | { type: "collapse/expanded-children"; path: string }
  | { type: "collapse/expanded-all" }
  | { type: "collapse/collapsed-all"; paths: readonly string[] }
  | { type: "context/synchronized"; scope: string; importSources: readonly string[]; nodes?: readonly ArchitectureReferenceNode[] };

export function createArchitectureExplorerUIState(scope: string, nodes: readonly ArchitectureReferenceNode[] = [], initialPath?: string): ArchitectureExplorerUIState {
  const feature = nodes.find((node) => node.role === "feature" && node.owner === scope.slice(scope.indexOf(":") + 1)) ??
    nodes.find((node) => node.role === "feature");
  const initial = initialPath ? nodes.find((node) => node.path === initialPath) : feature;
  const directories = nodes.filter((node) => node.kind === "directory").map((node) => node.path);
  return {
    search: "",
    treeView: "project",
    inspectorTab: "overview",
    selectedPath: initial?.path ?? "",
    selectedOwner: initial?.owner ?? "",
    importSource: null,
    collapsed: new Set(directories.filter((path) => !initial || (path !== initial.path && !initial.path.startsWith(`${path}/`)))),
    directories: new Set(directories),
    scope,
  };
}

function synchronizeContext(state: ArchitectureExplorerUIState, action: Extract<ArchitectureExplorerUIAction, { type: "context/synchronized" }>): ArchitectureExplorerUIState {
  const sourceIsValid = state.importSource !== null && state.importSource.scope === action.scope &&
    action.importSources.includes(state.importSource.path);
  const directories = action.nodes
    ? new Set(action.nodes.filter((node) => node.kind === "directory").map((node) => node.path))
    : state.directories;
  const directoriesChanged = directories.size !== state.directories.size || [...directories].some((path) => !state.directories.has(path));
  if (state.scope === action.scope && (state.importSource === null || sourceIsValid) && !directoriesChanged) return state;
  const collapsed = directoriesChanged
    ? new Set([...directories].filter((path) => !state.directories.has(path) || state.collapsed.has(path)))
    : state.collapsed;
  if (directoriesChanged && state.scope === action.scope) {
    const expanded = new Set(collapsed);
    for (const path of directories) {
      if (state.directories.has(path)) continue;
      const segments = path.split("/");
      for (let depth = 1; depth < segments.length; depth++) expanded.delete(segments.slice(0, depth).join("/"));
    }
    return { ...state, scope: action.scope, importSource: sourceIsValid ? state.importSource : null, directories, collapsed: expanded };
  }
  return { ...state, scope: action.scope, importSource: sourceIsValid ? state.importSource : null, directories, collapsed };
}

export function architectureExplorerUIReducer(
  state: ArchitectureExplorerUIState,
  action: ArchitectureExplorerUIAction,
): ArchitectureExplorerUIState {
  switch (action.type) {
    case "policy-projection/opened":
      return { ...state, importSource: null, search: "", collapsed: new Set() };
    case "search/changed":
      return state.search === action.value ? state : { ...state, search: action.value };
    case "view/changed":
      if (state.treeView === action.value && state.scope === action.scope && state.importSource === null) return state;
      return { ...state, treeView: action.value, scope: action.scope, importSource: null };
    case "inspector-tab/changed":
      return state.inspectorTab === action.value ? state : { ...state, inspectorTab: action.value };
    case "selection/revealed": {
      const collapsed = new Set(state.collapsed);
      if (action.previousRoot && state.directories.has(action.previousRoot)) collapsed.add(action.previousRoot);
      for (const root of [...action.ownerRoots, ...(action.path ? [action.path] : [])]) {
        const parts = root.split("/");
        for (let depth = 1; depth < parts.length; depth++) collapsed.delete(parts.slice(0, depth).join("/"));
      }
      if (action.path && action.ownerRoots.includes(action.path)) collapsed.delete(action.path);
      return { ...state, collapsed };
    }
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
    case "collapse/expanded-children": {
      const collapsed = new Set(state.collapsed);
      collapsed.delete(action.path);
      for (const path of state.directories) {
        if (path.split("/").slice(0, -1).join("/") === action.path) collapsed.delete(path);
      }
      return { ...state, collapsed };
    }
    case "collapse/expanded-all":
      return state.collapsed.size === 0 ? state : { ...state, collapsed: new Set() };
    case "collapse/collapsed-all":
      return { ...state, collapsed: new Set(action.paths) };
    case "context/synchronized": return synchronizeContext(state, action);
  }
}
