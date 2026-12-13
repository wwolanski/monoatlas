export interface IstanbulFile {
  s: Record<string, number>;
  f: Record<string, number>;
  b: Record<string, number[]>;
  statementMap: Record<string, { start: { line: number } }>;
  inputSourceMap?: { version?: number };
  sourceMap?: { version?: number };
}
