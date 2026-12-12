import type { WorkspaceOwner } from "@explorer/shared/ui/architecture/model/workspace-owner.types.js";
import type { RepositoryModelReference } from "@monoatlas/analyzer/architecture";


export const workspaceKindLabels = {
  "react-client": "React client",
  "node-server": "Node server",
  package: "Package",
  technical: "Technical",
  unmanaged: "Unmanaged",
} satisfies Record<WorkspaceOwner["kind"], string>;

export function workspaceOwners(reference: RepositoryModelReference): ReadonlyMap<string, WorkspaceOwner> {
  const owners: WorkspaceOwner[] = [
    ...reference.applications.map(({ id, root, profile }) => ({ id, root, kind: profile.id })),
    ...reference.packages.map(({ id, root }) => ({ id, root, kind: "package" as const })),
    ...reference.technical.map(({ id, root }) => ({ id, root, kind: "technical" as const })),
    ...reference.unmanaged.map(({ id, root }) => ({ id, root, kind: "unmanaged" as const })),
  ];
  return new Map(owners.map((owner) => [owner.root, owner]));
}

export function owningWorkspace(owners: ReadonlyMap<string, WorkspaceOwner>, path: string): WorkspaceOwner | undefined {
  let parent = path;
  while (parent && parent !== ".") {
    const owner = owners.get(parent);
    if (owner) return owner;
    const separator = parent.lastIndexOf("/");
    if (separator < 0) break;
    parent = parent.slice(0, separator);
  }
  return owners.get(".");
}
