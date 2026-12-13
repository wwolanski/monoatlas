import type { ServerContext } from "#src/features/repository/domain/server-port-references.types.js";

/** Project qualified server ownership into the common port recognizer's boundaries. */
export function serverPortAdapterReferences(boundaryContexts: readonly ServerContext[] = []): { nodes: { direction?: string | undefined; nodeId: string; owner: string; path: string; role: string; kind: string; }[]; }[] {
  const nodes = [];
  for (const context of boundaryContexts) {
    const { applicationId, unitId, workspaceId } = context ?? {};
    if (![applicationId, unitId, workspaceId].every((value) => typeof value === "string" && value.length > 0)) {
      throw new TypeError("Server port boundary contexts require applicationId, unitId, and workspaceId.");
    }
    const owner = serverOwnerIdentity(applicationId, unitId, workspaceId);
    if (context.publicEntry) {
      nodes.push({ nodeId: "feature.public-entry", owner, path: context.publicEntry, role: "public", kind: "file" });
    }
    for (const boundary of context.boundaries ?? []) {
      const nodeId = boundary.nodeId === "module.presentation" ? "feature.ui" : boundary.nodeId;
      const role = boundary.nodeId === "module.presentation" ? "ui" : boundary.role;
      nodes.push({ nodeId, owner, path: boundary.path, role, kind: "directory",
        ...(boundary.direction ? { direction: boundary.direction } : {}) });
    }
  }
  return [{ nodes }];
}

export function serverOwnerIdentity(applicationId: string, unitId: string, workspaceId: string): string {
  return `server:${encodeURIComponent(JSON.stringify([applicationId, unitId, workspaceId]))}`;
}
