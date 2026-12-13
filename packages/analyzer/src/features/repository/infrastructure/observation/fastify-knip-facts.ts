import path from "node:path";

import type fs from "node:fs";

interface KnipWorkspace { entry?: unknown }
interface KnipConfig extends KnipWorkspace { workspaces?: Record<string, KnipWorkspace> }

interface KnipObservation {
  entries?: string[];
  unknown: { path: string; reason: string; ruleIds: string[] }[];
  errors: { stage: string; field: string; ruleIds: string[]; message: string }[];
}

/** Inspect declarative Knip input without evaluating executable consumer configuration. */
export function collectFastifyKnipEntriesWith(filesystem: typeof fs, { root, tooling, application }: {
  root: string;
  tooling: { tools: { knip: { config?: string | null; enabled?: boolean } } };
  application: { root: string; paths: { source: string }; architecture: { fastify?: { registration: string } | null } };
}): KnipObservation {
  if (application.architecture.fastify?.registration !== "autoload") return { entries: undefined, unknown: [], errors: [] };
  const file = tooling.tools.knip.config;
  const unknown = (reason: string) => ({ entries: undefined, unknown: [{ path: application.paths.source, reason, ruleIds: ["TOOLING-010"] }], errors: [] });
  if (!file || tooling.tools.knip.enabled === false) return unknown("Knip discovery entries are unavailable while its configuration is absent or disabled.");
  if (!file.endsWith(".json")) return unknown("Executable Knip configurations are not evaluated by static discovery inspection.");
  let config: KnipConfig;
  try { config = JSON.parse(filesystem.readFileSync(path.resolve(root, file), "utf8")) as KnipConfig; }
  catch (error) { return { entries: undefined, unknown: [], errors: [{ stage: "fastify", field: file, ruleIds: ["TOOLING-010"], message: `Could not read Knip JSON inputs: ${error instanceof Error ? error.message : String(error)}` }] }; }
  const workspace = config.workspaces?.[application.root];
  const declared = workspace ? workspace.entry : config.workspaces ? undefined : config.entry;
  const entries = typeof declared === "string" ? [declared] : declared;
  if (!Array.isArray(entries) || !entries.every((entry): entry is string => typeof entry === "string" && !entry.startsWith("!"))) return unknown("Knip entries require explicit positive strings for the owning workspace; dynamic, excluded or unmatched workspace inputs remain unknown.");
  return { entries: workspace ? entries : entries.filter((entry) => entry.startsWith(`${application.root}/`)).map((entry) => entry.slice(application.root.length + 1)), unknown: [], errors: [] };
}
