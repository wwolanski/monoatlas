import { repositoryNavigation } from "@web/features/seed-design/domain/repository-draft.js";

import type { ArchitectureReferenceNode, RepositoryModelConfig, RepositoryModelReference, RepositorySeedProject, SeedProject, SeedProjectEntry } from "@monoatlas/analyzer/architecture";

interface RepositoryExplorerInput {
  seedProject: RepositorySeedProject | null;
  clientEditable: boolean;
  reference: RepositoryModelReference;
  applicationId: string | null;
  packageId: string | null;
  workspaceId: string | undefined;
  workspaces: RepositoryModelConfig["workspaces"];
}

function boundaryNode(path: string, role: string, description: string): ArchitectureReferenceNode {
  return { path, role, description, nodeId: `repository.${path}`, owner: "repository", kind: "directory", contentKind: "structural",
    presence: "optional", required: false, open: false, allowFiles: false, coverage: "guidance", rules: [], provenance: [] };
}

function repositoryContractNodes(reference: RepositoryModelReference, root: string): ArchitectureReferenceNode[] {
  const nodes = new Map<string, ArchitectureReferenceNode>();
  for (const entry of repositoryNavigation(reference)) {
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
export function repositoryExplorerProject(repository: RepositoryExplorerInput, client: SeedProject): {
  project: { entries: readonly (SeedProjectEntry & ArchitectureReferenceNode)[]; references: SeedProject["references"] };
  contractNodes: readonly ArchitectureReferenceNode[] | undefined;
} {
  const references = repository.clientEditable ? client.references : [];
  const app = repository.reference.applications.find((item) => item.id === repository.applicationId);
  const pkg = repository.reference.packages.find((item) => item.id === repository.packageId);
  const workspaceId = repository.workspaceId;
  const root = app?.root ?? pkg?.root ?? (workspaceId && repository.workspaces[workspaceId]?.root) ?? ".";
  const contractNodes = repository.clientEditable ? undefined : repositoryContractNodes(repository.reference, root);
  const activeEntries = new Map((repository.clientEditable ? client.entries : []).map((entry) => [entry.path, entry]));
  const entries = (repository.seedProject?.entries ?? []).map((entry): SeedProjectEntry & ArchitectureReferenceNode => {
    const active = activeEntries.get(entry.path);
    const generic = boundaryNode(entry.path, entry.kind === "directory" ? "directory" : "tooling", entry.reason?.message ?? "Generated repository file.");
    return { ...generic, ...active, ...entry,
      // Entries in another application's renderer may carry the same local feature IDs.
      owner: active?.owner ?? `repository:${entry.repositoryOwners?.[0]?.workspaceId ?? "."}`,
      technical: active ? active.technical : true,
      contentKind: entry.contentKind ?? active?.contentKind ?? (entry.kind === "directory" ? "structural" : "base"),
      ...(active?.exampleSet ?? entry.exampleSet ? { exampleSet: active?.exampleSet ?? entry.exampleSet } : {}),
      provenance: active?.provenance ?? [],
      reason: entry.reason,
    };
  });
  return { project: { entries, references }, contractNodes };
}
