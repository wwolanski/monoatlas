import { projectServerDirectories } from "@monoatlas/analyzer/architecture";
import { readRepositoryConfig } from "@monoatlas/analyzer/config";

import type { CliResult, CommandOptions } from "#cli/cli-contract.types.js";
import { writeJson } from "#cli/presentation/write-json.js";

/** Read-only projection of an existing server owner's declared directories. */
export function runDirectoriesCommand({ repositoryRoot, forwarded, format, write }: CommandOptions & { repositoryRoot: string }):
  CliResult & { projection: ReturnType<typeof projectServerDirectories> } {
  const match = forwarded.length === 2 && forwarded[0] === "--owner" && /^application:([a-zA-Z0-9._-]+)$/.exec(forwarded[1]);
  if (!match) throw new Error("Usage: matlas directories --owner application:<id> [--format json|text]");
  const { parsed } = readRepositoryConfig(repositoryRoot);
  if (parsed === undefined) throw new Error("No .monoatlas/config.yaml exists to inspect.");
  const projection = projectServerDirectories(parsed, match[1]);
  if (format === "json") writeJson(write, projection);
  else write(projection.directories.join("\n"));
  return { ok: true, command: "directories", diagnostics: [], errors: [], projection };
}
