export interface ReferenceNode {
  path: string;
  kind: "directory" | "file";
  role: string;
  description: string;
  open: boolean;
  allowFiles?: boolean;
  required: boolean;
  rules: string[];
  coverage: "enforced" | "guidance";
  template?: boolean;
}

export interface ReferenceTreeNode extends ReferenceNode {
  children: ReferenceTreeNode[];
}
