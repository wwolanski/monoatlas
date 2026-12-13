import type { ArchitectureExplorerTreeView, ArchitectureExplorerUIState } from "@web/features/architecture-explorer/ui/state/store/store.types.js";

import type { ArchitectureImportModel, ArchitectureReferenceNode, DecisionReferenceArchitecture, SeedProject, SeedProjectEntry } from "@monoatlas/analyzer/architecture";


type ExplorerProject = Pick<SeedProject, "entries" | "references">;

export function selectActiveReference(project: ExplorerProject, activeFeatureName: string): DecisionReferenceArchitecture | undefined {
  return project.references.find((reference) => reference.nodes.some((node) =>
    node.role === "feature" && node.path.endsWith(`/${activeFeatureName}`))) ?? project.references[0];
}

export function selectProjectTreeEntries(project: ExplorerProject): ArchitectureReferenceNode[] {
  return project.entries.map((entry) => ({
    ...entry,
    nodeId: entry.nodeId ?? `repository.${entry.path}`,
    owner: entry.owner ?? "repository",
    contentKind: entry.contentKind ?? (entry.kind === "directory" ? "structural" : "base"),
    role: entry.role ?? (entry.kind === "directory" ? "directory" : "tooling"),
    description: entry.description ?? entry.reason.message,
    open: entry.open ?? false,
    required: entry.required ?? false,
    coverage: entry.coverage ?? "guidance",
    rules: entry.rules ?? [],
    provenance: entry.provenance?.map((origin) => ({ ...origin })) ?? [],
  }));
}

export function selectTreeSource(
  view: ArchitectureExplorerTreeView,
  projectEntries: readonly ArchitectureReferenceNode[],
  activeReference: SeedProject["references"][number] | undefined,
): readonly ArchitectureReferenceNode[] {
  return view === "project"
    ? projectEntries
    : activeReference?.nodes.filter((node) => node.contentKind !== "starter" && node.contentKind !== "example") ?? [];
}

export function selectArchitectureImportSource(
  state: ArchitectureExplorerUIState,
  scope: string,
  importModel: ArchitectureImportModel,
): string | null {
  return state.importSource?.scope === scope && importModel.sources.includes(state.importSource.path)
    ? state.importSource.path
    : null;
}

interface ArchitectureExplorerSelection {
  selectedEntry: SeedProjectEntry | undefined;
  selectedReference: SeedProject["references"][number] | undefined;
  referenceNode: ArchitectureReferenceNode | undefined;
  selected: ArchitectureReferenceNode | SeedProjectEntry | undefined;
}

export function selectArchitectureExplorerSelection(
  state: ArchitectureExplorerUIState,
  project: ExplorerProject,
  activeFeatureName: string,
  activeReference: SeedProject["references"][number] | undefined,
  visibleNodes?: readonly ArchitectureReferenceNode[],
): ArchitectureExplorerSelection {
  const candidates = visibleNodes ?? (state.treeView === "project" ? project.entries : activeReference?.nodes ?? []);
  const selected = candidates.find((node) => node.path === state.selectedPath) ??
    (state.selectedPath === "." ? undefined : candidates.find((node) => node.role === "feature" && node.owner === activeFeatureName) ?? candidates[0]);
  const selectedEntry = project.entries.find((entry) => entry.path === selected?.path);
  const selectedReference = project.references.find((reference) => reference.nodes.some((node) => node.path === selected?.path)) ?? activeReference;
  const referenceNode = selectedReference?.nodes.find((node) => node.path === selected?.path);
  return { selectedEntry, selectedReference, referenceNode, selected };
}
