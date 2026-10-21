import type { ArchitectureReferenceNode } from "@repoatlas/analyzer/architecture";

export interface ReferenceTreeNode extends ArchitectureReferenceNode {
  content?: string;
  technical?: boolean;
  children: ReferenceTreeNode[];
}
