import type { ArchitectureReferenceNode } from "@repoatlas/analyzer/architecture";

interface TreeFlash {
  kind: "added" | "removed";
  revision: number;
}

export interface TreeFeedback {
  source: readonly ArchitectureReferenceNode[];
  entries: readonly ArchitectureReferenceNode[];
  flashes: ReadonlyMap<string, TreeFlash>;
  removed: ReadonlySet<string>;
  unread: ReadonlySet<string>;
  revision: number;
}
