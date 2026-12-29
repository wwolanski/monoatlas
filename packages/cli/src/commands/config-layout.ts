import { inspectConfigurationLayout, migrateConfigurationLayout, resolveRepositoryRoot } from "@monoatlas/analyzer/config";

import type { CliResult, CommandOptions } from "#cli/cli-contract.types.js";
import { writeJson } from "#cli/presentation/write-json.js";

/** Configuration layout is an explicit opt-in check and migration previews by default. */
export function runConfigLayoutCommand({ root, forwarded, format, write }: CommandOptions): CliResult {
  const [operation, ...args] = forwarded;
  if (operation !== "layout" && operation !== "migrate") throw new Error("Use matlas config layout or matlas config migrate [--apply].");
  if (args.some((arg) => arg !== "--apply") || args.filter((arg) => arg === "--apply").length > 1 ||
      operation === "layout" && args.length) throw new Error("Use matlas config layout or matlas config migrate [--apply].");
  const repositoryRoot = resolveRepositoryRoot(root);
  const result = operation === "layout" ? inspectConfigurationLayout(repositoryRoot)
    : migrateConfigurationLayout(repositoryRoot, args.includes("--apply"));
  const ok = "ok" in result ? result.ok : true;
  if (format === "json") writeJson(write, result, 2);
  else if ("issues" in result) {
    write(result.issues.length ? result.issues.map(({ path, message }) => `${path}: ${message}`).join("\n") : "Configuration layout is valid.");
  } else {
    write(result.writes.length ? result.writes.map(({ path, kind }) => `${kind} ${path}`).join("\n") : "Configuration layout is unchanged.");
    if (!result.applied && result.writes.length) write("Preview only. Run matlas config migrate --apply to write these files.");
  }
  return { command: "config", ok, errors: "issues" in result ? result.issues : [], diagnostics: [] };
}
