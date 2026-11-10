import type { RepositoryEditorState } from "@web/features/seed-design/application/state/store/seed-design-store.types.js";
import { repositoryNavigation } from "@web/features/seed-design/domain/repository-draft.js";

import type { ArchitectureReferenceNode, SeedProject, SeedProjectEntry } from "@repoatlas/analyzer/architecture";

function boundaryNode(path: string, role: string, description: string): ArchitectureReferenceNode {
  return { path, role, description, nodeId: `repository.${path}`, owner: "repository", kind: "directory", contentKind: "structural",
    presence: "optional", required: false, open: false, allowFiles: false, coverage: "guidance", rules: [], provenance: [] };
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
  const root = app?.root ?? pkg?.root ?? ".";
  const contractNodes = repository.clientEditable ? undefined : repositoryNavigation(repository.reference)
    .filter((entry) => root === "." || entry.path === root || entry.path.startsWith(`${root}/`))
    .map((entry) => boundaryNode(entry.path, entry.kind, `${entry.label} · ${entry.kind}`));
  const entries = (repository.seedProject?.entries ?? []).map((entry): SeedProjectEntry => {
    const active = activeEntries.get(entry.path);
    const generic = boundaryNode(entry.path, entry.kind === "directory" ? "directory" : "tooling", entry.reason.message);
    return { ...generic, ...active, ...entry,
      // Entries in another application's renderer may carry the same local feature IDs.
      owner: active?.owner ?? `repository:${entry.repositoryOwners?.[0]?.workspaceId ?? "."}`,
      technical: active ? active.technical : true,
      contentKind: active?.contentKind ?? "base",
      provenance: active?.provenance ?? [],
      reason: entry.reason,
    };
  });
  return { project: { entries, references }, contractNodes };
}
