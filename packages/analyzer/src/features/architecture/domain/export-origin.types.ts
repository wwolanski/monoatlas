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
}
