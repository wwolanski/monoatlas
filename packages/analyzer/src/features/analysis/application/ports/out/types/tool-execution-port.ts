export type Execute = (command: string, args: readonly string[], options: {
  cwd: string;
  encoding: "utf8";
  maxBuffer: number;
  stdio: ["ignore", "pipe", "pipe"];
}) => {
  status: number | null;
  signal?: string | null;
  error?: Error;
  stdout: string;
  stderr: string;
};
