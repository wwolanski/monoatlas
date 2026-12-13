import { parseArguments } from "#cli/arguments.js";
import type { CliOptions, CliResult } from "#cli/cli-contract.types.js";
import { runParsed } from "#cli/run-parsed.js";

export type { CliOptions, CliResult } from "#cli/cli-contract.types.js";

export async function runMonoAtlas({
  root = process.cwd(),
  argv = [],
  ...options
}: CliOptions = {}): Promise<CliResult> {
  const parsed = parseArguments(argv, { root });
  return runParsed(parsed, { root, ...options });
}
