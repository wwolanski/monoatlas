export interface WorkspaceOwner {
  id: string;
  root: string;
  kind: "react-client" | "node-server" | "package" | "technical" | "unmanaged";
}
