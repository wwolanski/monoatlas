export type EvidenceFinding = {
  ruleId: string;
  suiteId?: string;
  owner?: string | null;
  path?: string | null;
  file?: string | null;
  location?: {file?: string};
  status?: string;
  passed?: boolean | null;
  message?: string;
  missing?: readonly string[];
  reason?: string;
  enabled?: boolean;
  excepted?: boolean;
  severity?: string;
  controlPath?: string;
}
