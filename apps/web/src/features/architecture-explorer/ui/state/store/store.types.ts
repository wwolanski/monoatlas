export type ArchitectureExplorerTreeView = "project" | "reference";

interface ArchitectureExplorerImportSource {
  path: string;
  scope: string;
}

export interface ArchitectureExplorerUIState {
  search: string;
  treeView: ArchitectureExplorerTreeView;
  inspectorTab: string;
  selectedPath: string;
  selectedOwner: string;
  importSource: ArchitectureExplorerImportSource | null;
  collapsed: ReadonlySet<string>;
  directories: ReadonlySet<string>;
  scope: string;
}
