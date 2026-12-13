export interface WorkIdentity {
  workId: string;
  inputDigest: string;
  ordinal: number;
  provider: string;
  owners: readonly string[];
  part: string | null;
  project: string | null;
}
