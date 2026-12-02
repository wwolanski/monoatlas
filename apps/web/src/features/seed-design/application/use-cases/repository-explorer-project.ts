import type { RepositoryEditorState } from "@web/features/seed-design/application/state/store/seed-design-store.types.js";
import { repositoryNavigation } from "@web/features/seed-design/domain/repository-draft.js";

import type { ArchitectureReferenceNode, SeedProject, SeedProjectEntry } from "@repoatlas/analyzer/architecture";

function boundaryNode(path: string, role: string, description: string): ArchitectureReferenceNode {
  return { path, role, description, nodeId: `repository.${path}`, owner: "repository", kind: "directory", contentKind: "structural",
    presence: "optional", required: false, open: false, allowFiles: false, coverage: "guidance", rules: [], provenance: [] };
}

function repositoryContractNodes(repository: RepositoryEditorState, root: string): ArchitectureReferenceNode[] {
  const nodes = new Map<string, ArchitectureReferenceNode>();
  for (const entry of repositoryNavigation(repository.reference)) {
    if (entry.path === "." || (root !== "." && entry.path !== root && !entry.path.startsWith(root + "/"))) continue;
    const parts = entry.path.split("/");
    for (let depth = root === "." ? 1 : root.split("/").length; depth < parts.length; depth++) {
      const path = parts.slice(0, depth).join("/");
      if (!nodes.has(path)) nodes.set(path, boundaryNode(path, "directory", "Parent of a declared repository location."));
    }
    nodes.set(entry.path, { ...boundaryNode(entry.path, entry.kind === "role" ? entry.label : entry.kind, entry.label), kind: entry.kind === "file" ? "file" : "directory" });
  }
  return [...nodes.values()];
}

/** Keep React resolver inputs scoped to one app; repository paths remain globally unique. */
export function repositoryExplorerProject(repository: RepositoryEditorState, client: SeedProject): {
  project: Pick<SeedProject, "entries" | "references">;
  contractNodes: readonly ArchitectureReferenceNode[] | undefined;
} {
  const references = repository.clientEditable ? client.references : [];
  const activeEntries = new Map((repository.clientEditable ? client.entries : []).map((entry) => [entry.path, entry]));
  const app = repository.reference.applications.find((item) => item.id === repository.inspection.applicationId);
  const pkg = repository.reference.packages.find((item) => item.id === repository.inspection.packageId);
  const workspaceId = repository.inspection.workspaceId ?? (repository.inspection.owner && "workspaceId" in repository.inspection.owner ? repository.inspection.owner.workspaceId : undefined);
  const root = app?.root ?? pkg?.root ?? (workspaceId && repository.config.workspaces[workspaceId]?.root) ?? ".";
  const contractNodes = repository.clientEditable ? undefined : repositoryContractNodes(repository, root);
  const entries = (repository.seedProject?.entries ?? []).map((entry): SeedProjectEntry => {
    const active = activeEntries.get(entry.path);
    const generic = boundaryNode(entry.path, entry.kind === "directory" ? "directory" : "tooling", entry.reason.message);
    return { ...generic, ...active, ...entry,
      // Entries in another application's renderer may carry the same local feature IDs.
      owner: active?.owner ?? `repository:${entry.repositoryOwners?.[0]?.workspaceId ?? "."}`,
      technical: active ? active.technical : true,
      contentKind: active?.contentKind ?? (entry.kind === "directory" ? "structural" : "base"),
      provenance: active?.provenance ?? [],
      reason: entry.reason,
    };
  });
  return { project: { entries, references }, contractNodes };
}
