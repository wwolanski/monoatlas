export interface MigrationWrite {
  readonly path: string;
  readonly expected: string | null;
  readonly contents: string | null;
}
