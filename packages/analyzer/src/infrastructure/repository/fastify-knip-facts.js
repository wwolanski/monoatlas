import fs from "node:fs";
import path from "node:path";

/** Inspect declarative Knip input without evaluating executable consumer configuration. */
export function collectFastifyKnipEntries({ root, tooling, application }) {
  if (application.architecture.fastify?.registration !== "autoload") return { entries: undefined, unknown: [], errors: [] };
  const file = tooling.tools.knip.config;
  const unknown = (reason) => ({ entries: undefined, unknown: [{ path: application.paths.source, reason, ruleIds: ["TOOLING-010"] }], errors: [] });
  if (!file || tooling.tools.knip.enabled === false) return unknown("Knip discovery entries are unavailable while its configuration is absent or disabled.");
  if (!file.endsWith(".json")) return unknown("Executable Knip configurations are not evaluated by static discovery inspection.");
  let config;
  try { config = JSON.parse(fs.readFileSync(path.resolve(root, file), "utf8")); }
  catch (error) { return { entries: undefined, unknown: [], errors: [{ stage: "fastify", field: file, ruleIds: ["TOOLING-010"], message: `Could not read Knip JSON inputs: ${error.message}` }] }; }
  const workspace = config.workspaces?.[application.root];
  const declared = workspace ? workspace.entry : config.workspaces ? undefined : config.entry;
  const entries = typeof declared === "string" ? [declared] : declared;
  if (!Array.isArray(entries) || entries.some((entry) => typeof entry !== "string" || entry.startsWith("!"))) return unknown("Knip entries require explicit positive strings for the owning workspace; dynamic, excluded or unmatched workspace inputs remain unknown.");
  return { entries: workspace ? entries : entries.filter((entry) => entry.startsWith(`${application.root}/`)).map((entry) => entry.slice(application.root.length + 1)), unknown: [], errors: [] };
}
