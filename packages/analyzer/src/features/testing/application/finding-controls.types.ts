export type EvidenceFinding = {
  ruleId: string;
  suiteId?: string;
  owner?: string | null;
  path?: string | null;
  file?: string | null;
  location?: {file?: string};
  status?: string;
  passed?: boolean | null;
  enabled?: boolean;
  excepted?: boolean;
  severity?: string;
  controlPath?: string;
}
