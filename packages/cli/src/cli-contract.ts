export interface CliOptions {
  root?: string;
  argv?: readonly string[];
  write?: (message: string) => void;
  writeOutput?: (message: string, stream: "stdout" | "stderr") => void;
  signal?: AbortSignal;
}

export interface CliResult {
  command: string;
  ok: boolean;
  exitCode?: number;
  errors: readonly unknown[];
  diagnostics?: readonly unknown[];
}

export interface CommandOptions {
  root: string;
  forwarded: string[];
  format?: "text" | "json";
  write: (message: string) => void;
}
