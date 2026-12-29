import { inspectConfigurationLayout, migrateConfigurationLayout, migrateConfigurationV4, resolveRepositoryRoot } from "@monoatlas/analyzer/config";

import type { CliResult, CommandOptions } from "#cli/cli-contract.types.js";
import { writeJson } from "#cli/presentation/write-json.js";

/** Configuration layout is an explicit opt-in check and migration previews by default. */
export function runConfigLayoutCommand({ root, forwarded, format, write }: CommandOptions): CliResult {
  const [operation, ...args] = forwarded;
  const usage = "Use matlas config layout or matlas config migrate [--to 4] [--apply | --recover].";
  if (operation !== "layout" && operation !== "migrate") throw new Error(usage);
  let to: string | undefined;
  let apply = false;
  let recover = false;
  for (const [index, argument] of args.entries()) {
    if (argument === "4" && args[index - 1] === "--to") continue;
    if (argument === "--apply" && !apply) apply = true;
    else if (argument === "--recover" && !recover) recover = true;
    else if (argument === "--to" && to === undefined && args[index + 1] === "4") to = "4";
    else if (argument === "--to=4" && to === undefined) to = "4";
    else throw new Error(usage);
  }
  if (operation === "layout" && args.length || recover && (to !== "4" || apply)) throw new Error(usage);
  const repositoryRoot = resolveRepositoryRoot(root);
  const result = operation === "layout" ? inspectConfigurationLayout(repositoryRoot)
    : to === "4" ? migrateConfigurationV4(repositoryRoot, { apply, recover }) : migrateConfigurationLayout(repositoryRoot, apply);
  const ok = "ok" in result ? result.ok : true;
  if (format === "json") writeJson(write, result, 2);
  else if ("issues" in result) {
    write(result.issues.length ? result.issues.map(({ path, message }) => `${path}: ${message}`).join("\n") : "Configuration layout is valid.");
  } else {
    if ("recovery" in result && result.recovery) write(`Configuration migration recovery: ${result.recovery}.`);
    if ("transfers" in result) for (const { from, to } of result.transfers) write(`Inherits: ${from.join(".")} → ${to.join(".")}`);
    write(result.writes.length ? result.writes.map(({ path, kind }) => `${kind} ${path}`).join("\n") : "Configuration layout is unchanged.");
    if (!result.applied && result.writes.length) write(`Preview only. Run matlas config migrate${to === "4" ? " --to 4" : ""} --apply to write these files.`);
  }
  return { command: "config", ok, errors: "issues" in result ? result.issues : [], diagnostics: [] };
}
