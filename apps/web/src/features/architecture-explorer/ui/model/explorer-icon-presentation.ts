
import { fileIconKind } from "@web/shared/ui/architecture/model/file-icon-registry.js";
import { structureIconName, structureIconTarget } from "@web/shared/ui/architecture/model/structure-icon-registry.js";

import type { ArchitectureReferenceNode, SeedProjectEntry } from "@monoatlas/analyzer/architecture";
import type { FileIconKind, StructureIconName, StructureIconOverrides, StructureIconTarget } from "@web/shared/ui/architecture/model/structure-icons.types.js";
import type { WorkspaceOwner } from "@web/shared/ui/architecture/model/workspace-owner.types.js";

export function getExplorerIconPresentation(
  selected: ArchitectureReferenceNode | SeedProjectEntry | undefined,
  workspace: WorkspaceOwner | undefined,
  declaredKind: Parameters<typeof structureIconTarget>[2],
  overrides: StructureIconOverrides,
  nodes: readonly ArchitectureReferenceNode[],
): { target: StructureIconTarget | undefined; iconName: StructureIconName | undefined; fileTypes: FileIconKind[] } {
  const target = selected ? structureIconTarget(selected, workspace?.kind, declaredKind) : undefined;
  const iconName = target ? structureIconName(target, overrides) : undefined;
  const fileTypes = [...new Set(nodes.flatMap((node) => node.kind === "file" ? [fileIconKind(node.path)] : []))];
  return { target, iconName, fileTypes };
}
