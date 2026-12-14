export interface Binding {
  imported: string;
  exported: string;
  line?: number;
  column?: number;
  except?: readonly string[];
}

export interface ExportEdge {
  path: string;
  line?: number;
  column?: number;
  form?: string;
  status?: string;
  host?: string;
  sourceTarget?: string | null;
  target?: string | null;
  importedNames?: readonly string[] | null;
  forwarded?: readonly Binding[];
  composition?: boolean;
  targetDeclarations?: readonly { exported: string; line: number; parameter?: number; creates?: boolean }[];
  surface?: readonly SurfaceBinding[];
}
export interface SurfaceBinding {
  exported: string;
  imported: string;
  line: number;
  column: number;
  relation: "delegate" | "property" | "instance" | "factory" | "argument" | "signature" | "operation" | "dynamic";
  call?: number;
  parameter?: number;
  member?: string;
}
