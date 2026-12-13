export interface OutputOptions {
  select?: string;
  full?: boolean;
  offset?: number;
  limit?: number;
  output?: string;
}

export type RawOutput = Omit<OutputOptions, "offset" | "limit"> & { offset?: string; limit?: string };
