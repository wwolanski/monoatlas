interface ConfigurationFileChange {
  readonly path: string;
  readonly sourceFingerprint: string | null;
  readonly remove?: true;
}

export interface ChangeOperation {
  kind: "create-directory" | "create-file" | "update-file" | "move-file" | "update-config" | "reorganize-file";
  path: string;
  to?: string;
  automatic: boolean;
  reason: { code: string; message?: string };
  contents?: string;
  contentFingerprint?: string;
  sourceFingerprint?: string;
  configurationFiles?: ConfigurationFileChange[];
  configurationDirectories?: string[];
  destinations?: string[];
  templateId?: string;
  templateVersion?: number;
  libraryIntegrationNodeId?: string;
}

export interface ExpandedOperation {
  kind: "create-directory" | "create-file" | "update-file" | "remove-file" | "update-config";
  path: string;
  before?: null;
  after?: string | null;
  beforePath?: string;
  sourceFingerprint?: string;
  moveSource?: string;
  logicalPath?: string;
}
