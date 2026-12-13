export interface Contribution {
  group: string;
  recognized: ReadonlySet<string>;
  violation: boolean;
  reason: string | null;
}
