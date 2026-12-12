import type { ArchitectureReferenceNode } from "@monoatlas/analyzer/architecture";

export interface ReferenceTreeNode extends ArchitectureReferenceNode {
  content?: string;
  technical?: boolean;
  children: ReferenceTreeNode[];
}
