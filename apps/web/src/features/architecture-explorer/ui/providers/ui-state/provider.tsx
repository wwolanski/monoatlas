import { useCallback, useMemo, useReducer, type ReactElement, type ReactNode } from "react";

import { ArchitectureExplorerUIStateContext } from "@web/features/architecture-explorer/ui/providers/ui-state/context.js";
import type { ArchitectureExplorerUIRuntime } from "@web/features/architecture-explorer/ui/providers/ui-state/provider.types.js";
import { architectureExplorerUIReducer, createArchitectureExplorerUIState } from "@web/features/architecture-explorer/ui/state/store/store.js";

import type { ArchitectureReferenceNode } from "@repoatlas/analyzer/architecture";

export function ArchitectureExplorerUIStateProvider({ activeFeatureName, referenceNodes, availableImportSourcesByScope, children }: {
  activeFeatureName: string;
  referenceNodes: readonly ArchitectureReferenceNode[];
  availableImportSourcesByScope: Readonly<Record<string, readonly string[]>>;
  children: ReactNode;
}): ReactElement {
  const [state, dispatch] = useReducer(
    architectureExplorerUIReducer,
    { scope: `project:${activeFeatureName}`, nodes: referenceNodes },
    ({ scope, nodes }) => createArchitectureExplorerUIState(scope, nodes),
  );
  const scope = `${state.treeView}:${activeFeatureName}`;
  const importSources = availableImportSourcesByScope[scope] ?? [];
  if (state.scope !== scope || (state.importSource && (
    state.importSource.scope !== scope || !importSources.includes(state.importSource.path)
  ))) {
    dispatch({ type: "context/synchronized", scope, importSources });
  }

  const setSearch = useCallback((value: string) => dispatch({ type: "search/changed", value }), []);
  const setTreeView = useCallback((value: "project" | "reference") => {
    dispatch({ type: "view/changed", value, scope: `${value}:${activeFeatureName}` });
  }, [activeFeatureName]);
  const setInspectorTab = useCallback((value: string) => dispatch({ type: "inspector-tab/changed", value }), []);
  const selectNode = useCallback((path: string, owner: string) => dispatch({ type: "selection/changed", path, owner }), []);
  const toggleImportSource = useCallback((path: string) => {
    dispatch({ type: "import-source/toggled", path, scope: `${state.treeView}:${activeFeatureName}` });
  }, [activeFeatureName, state.treeView]);
  const clearImportSource = useCallback(() => dispatch({ type: "import-source/cleared" }), []);
  const toggleCollapsed = useCallback((path: string) => dispatch({ type: "collapse/toggled", path }), []);
  const expandAll = useCallback(() => dispatch({ type: "collapse/expanded-all" }), []);
  const collapseAll = useCallback((paths: readonly string[]) => dispatch({ type: "collapse/collapsed-all", paths }), []);
  const actions: ArchitectureExplorerUIRuntime["actions"] = useMemo(() => ({
    setSearch,
    setTreeView,
    setInspectorTab,
    selectNode,
    toggleImportSource,
    clearImportSource,
    toggleCollapsed,
    expandAll,
    collapseAll,
  }), [setSearch, setTreeView, setInspectorTab, selectNode, toggleImportSource, clearImportSource, toggleCollapsed, expandAll, collapseAll]);
  const value: ArchitectureExplorerUIRuntime = useMemo(() => ({ state, actions }), [state, actions]);

  return <ArchitectureExplorerUIStateContext.Provider value={value}>{children}</ArchitectureExplorerUIStateContext.Provider>;
}
