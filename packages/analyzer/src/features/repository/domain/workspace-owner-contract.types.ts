interface WorkspaceOwnerCandidate {
  root?: string;
  managed?: boolean;
}

/** Selects the most specific owning workspace for an absolute file path. */
export interface WorkspaceOwnerLookup {
  <T extends WorkspaceOwnerCandidate>(
    root: string,
    inventory: { nodes: readonly T[] },
    absolutePath: string,
  ): T | null;
}
