export type Issue = { line?: number; column?: number; evidence?: object } & (
  | { values: Record<string, string>; unknown?: never }
  | { unknown: string }
);

export interface Location {
  line?: number;
  column?: number;
}
