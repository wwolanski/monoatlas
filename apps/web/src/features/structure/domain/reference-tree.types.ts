import type { ArchitectureReferenceNode } from "@repoatlas/analyzer/architecture";

export interface ReferenceTreeNode extends ArchitectureReferenceNode {
  children: ReferenceTreeNode[];
}
