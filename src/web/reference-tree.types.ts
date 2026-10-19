export interface ReferenceNode {
  path: string;
  kind: "directory" | "file";
  role: string;
  module?: string;
  description: string;
  open: boolean;
  allowFiles?: boolean;
  required: boolean;
  presence?: "required" | "optional" | "illustrative";
  rules: string[];
  coverage: "enforced" | "guidance";
  template?: boolean;
  provenance?: ReferenceProvenance[];
}

interface ReferenceProvenance {
  kind: string;
  id: string;
  value?: string | boolean;
  scope?: string;
  owner?: string;
  source?: string;
}

export interface ReferenceTreeNode extends ReferenceNode {
  children: ReferenceTreeNode[];
}
