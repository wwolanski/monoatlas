import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { minimatch } from "minimatch";

import type { WorkspaceInventory, WorkspaceRecord } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { KNIP_UNMAPPED_ISSUE_TYPES } from "#src/features/analysis/domain/provider-rules.js";
import { KNIP_NO_TSCONFIG, normalizeKnipAnalysis, knipFindings, parseKnipJson, resolveKnipRuntime } from "#src/features/analysis/infrastructure/knip/knip.js";
import {
  invokeWorkspaceTool, workspaceOwnerForPath, workspaceToolConfig, workspaceToolErrorMessage,
  workspaceToolRequireFrom, workspaceToolStatusRecord,
} from "#src/features/repository/observations.js";
import { observeRepositorySelection } from "#src/features/repository/selection.js";

type Invoke = (executable: string, args: string[], options: { root: string; timeoutMs: number; maxBuffer: number }) =>
  { status: number | null; stdout: string; stderr: string; timedOut?: boolean; signal?: string | null };
interface KnipResult {
  diagnostics: ReturnType<typeof knipFindings>["diagnostics"];
  errors: { stage: string; message: string }[];
  records: WorkspaceRecord[];
  reportedOwners?: string[];
}
interface JsonRecord { [key: string]: unknown }
interface KnipTooling {
  rules?: object;
  ignores?: readonly string[];
  respectGitignore?: boolean;
  tools?: { knip?: {
    enabled?: boolean;
    analysis?: unknown;
    config?: string | null;
    includeUnmappedIssues?: boolean;
    treatConfigHintsAsErrors?: boolean;
    directory?: string;
    project?: string | null;
  } };
}

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function drizzleConfigFromScripts(root: string, workspaceRoot: string): string | undefined {
  const absoluteWorkspace = path.resolve(root, workspaceRoot);
  const relativeWorkspace = path.relative(root, absoluteWorkspace);
  if (relativeWorkspace.startsWith("..") || path.isAbsolute(relativeWorkspace) || !fs.existsSync(absoluteWorkspace)) return undefined;
  let realWorkspace: string;
  try {
    const realRelativeWorkspace = path.relative(fs.realpathSync(root), fs.realpathSync(absoluteWorkspace));
    if (realRelativeWorkspace.startsWith("..") || path.isAbsolute(realRelativeWorkspace)) return undefined;
    realWorkspace = fs.realpathSync(absoluteWorkspace);
  } catch { return undefined; }
  let manifest: unknown;
  try {
    const file = path.join(absoluteWorkspace, "package.json");
    if (!fs.lstatSync(file).isFile()) return undefined;
    manifest = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
  }
  catch { return undefined; }
  if (!isRecord(manifest) || !isRecord(manifest.scripts)) return undefined;
  const configs = new Set<string>();
  for (const script of Object.values(manifest.scripts)) {
    if (typeof script !== "string" || /[;&|`$<>\\]/.test(script)) continue;
    const tokens = script.trim().split(/\s+/);
    if (tokens[0] !== "drizzle-kit") continue;
    const configArguments: string[] = [];
    for (let index = 1; index < tokens.length; index += 1) {
      const token = tokens[index];
      if (token.startsWith("--config=")) configArguments.push(token.slice("--config=".length));
      else if (token === "--config") configArguments.push(tokens[++index] ?? "");
    }
    if (configArguments.length !== 1) continue;
    const declared = configArguments[0];
    if (!declared || !/^[\w./-]+\.(?:[cm]?[jt]s|json)$/.test(declared) || path.isAbsolute(declared) || declared.split(/[\\/]/).includes("..")) continue;
    const absoluteConfig = path.resolve(absoluteWorkspace, declared);
    const relativeConfig = path.relative(absoluteWorkspace, absoluteConfig);
    if (relativeConfig.startsWith("..") || path.isAbsolute(relativeConfig)) continue;
    try {
      if (!fs.statSync(absoluteConfig).isFile()) continue;
      const realConfig = fs.realpathSync(absoluteConfig);
      const realRelative = path.relative(realWorkspace, realConfig);
      if (realRelative.startsWith("..") || path.isAbsolute(realRelative)) continue;
    } catch { continue; }
    configs.add(relativeConfig.split(path.sep).join("/"));
  }
  return configs.size === 1 ? [...configs][0] : undefined;
}

function projectedKnipConfig(root: string, configPath: string, inventory: Pick<WorkspaceInventory, "nodes">): { path: string; cleanup: () => void } | undefined {
  if (path.extname(configPath).toLowerCase() !== ".json") return undefined;
  let config: unknown;
  try { config = JSON.parse(fs.readFileSync(configPath, "utf8")) as unknown; }
  catch { return undefined; }
  if (!isRecord(config) || Object.hasOwn(config, "drizzle")) return undefined;
  const workspaces = config.workspaces;
  if (workspaces !== undefined && !isRecord(workspaces)) return undefined;
  const projectedWorkspaces: JsonRecord = isRecord(workspaces) ? { ...workspaces } : {};
  let changed = false;
  for (const node of inventory.nodes) {
    if (node.root === "." || node.root === "") continue;
    const matching = Object.keys(projectedWorkspaces).filter((key) => minimatch(node.root, key));
    // Knip chooses one matching workspace. Adding an exact key must preserve
    // inherited entry points and ignores, including plugin-specific settings.
    if (!Object.hasOwn(projectedWorkspaces, node.root) && matching.length > 1) continue;
    const workspace = projectedWorkspaces[node.root] ?? projectedWorkspaces[matching[0]];
    if (workspace !== undefined && !isRecord(workspace)) continue;
    if (isRecord(workspace) && Object.hasOwn(workspace, "drizzle")) continue;
    const drizzleConfig = drizzleConfigFromScripts(root, node.root);
    if (!drizzleConfig) continue;
    projectedWorkspaces[node.root] = { ...(isRecord(workspace) ? workspace : {}), drizzle: { config: drizzleConfig } };
    changed = true;
  }
  if (!changed) return undefined;
  const projected = { ...config, workspaces: projectedWorkspaces };
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-knip-"));
  const candidate = path.join(scratch, "knip.json");
  const cleanup = () => fs.rmSync(scratch, { recursive: true, force: true });
  try {
    fs.writeFileSync(candidate, JSON.stringify(projected), { flag: "wx" });
    return { path: candidate, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}

export function runWorkspaceKnip(root: string, config: KnipTooling | { tooling: KnipTooling }, inventory: Pick<WorkspaceInventory, "nodes"> & Partial<Pick<WorkspaceInventory, "files" | "excluded" | "assetFiles" | "repositorySelection">>, timeoutMs: number, invoke: Invoke = invokeWorkspaceTool): KnipResult {
  const tooling = "tooling" in config ? workspaceToolConfig(config) : config;
  const options = tooling.tools?.knip ?? {};
  const owner = { kind: "repository" };
  const executor = { provider: "knip", integration: "cli", rule: "knip" };
  const configurationFailure = (message: string) => ({
    diagnostics: [],
    errors: [{ stage: "knip", message }],
    records: [workspaceToolStatusRecord({ executor, owner, status: "failed", kind: "repository",
      description: "Knip configuration is invalid.", error: { kind: "configuration", message } })],
  });
  if (options.enabled === false) return { diagnostics: [], errors: [], records: [{ executor, owner, status: "disabled", scope: { kind: "repository", paths: [], projects: [], coverage: "unknown", description: "Knip is disabled." } }] };
  let analysis;
  try {
    analysis = normalizeKnipAnalysis(options.analysis);
  } catch (error) {
    return configurationFailure(workspaceToolErrorMessage(error));
  }
  const knipConfig = options.config ?? ".monoatlas/knip.json";
  const absoluteConfig = path.resolve(root, knipConfig);
  if (!fs.existsSync(absoluteConfig)) {
    const message = `Knip config "${knipConfig}" could not be found at "${absoluteConfig}".`;
    return configurationFailure(message);
  }
  if (path.extname(absoluteConfig).toLowerCase() === ".json") {
    try {
      JSON.parse(fs.readFileSync(absoluteConfig, "utf8"));
    } catch (error) {
      return configurationFailure(`Knip JSON config "${knipConfig}" is invalid: ${workspaceToolErrorMessage(error)}`);
    }
  }
  try {
    const require = workspaceToolRequireFrom(import.meta.url);
    const { bin, version } = resolveKnipRuntime(require);
    const ruleControls = tooling.rules ?? {};
    // Native v2 workspace graph owns DEPS-003/005; Knip must not duplicate them.
    const issueTypes = ["files", "exports", "types", "enumMembers", "duplicates", "dependencies", "devDependencies", "unresolved",
      ...(options.includeUnmappedIssues === true ? KNIP_UNMAPPED_ISSUE_TYPES : [])];
    const selection = tooling.respectGitignore === false ? null : inventory.repositorySelection ?? observeRepositorySelection(root, {
      respectGitignore: true, requiredPaths: inventory.files?.map(({ path: file }) => file),
    });
    const projectedConfig = projectedKnipConfig(root, absoluteConfig, inventory);
    const args = [bin, "--reporter", "json", "--no-progress", "--include", issueTypes.join(","), "--config", projectedConfig?.path ?? absoluteConfig];
    if (selection) args.push("--no-gitignore");
    if (options.treatConfigHintsAsErrors === true) {
      args.push("--reporter", "symbols", "--treat-config-hints-as-errors");
    }
    if (analysis.strict) args.push("--strict");
    else if (analysis.production) args.push("--production");
    if (options.directory) args.push("--directory", options.directory);
    if (options.project !== undefined && options.project !== "auto") {
      args.push("--tsConfig", options.project ?? KNIP_NO_TSCONFIG);
    }
    let result: ReturnType<Invoke>;
    try { result = invoke(process.execPath, args, { root, timeoutMs, maxBuffer: 32 * 1024 * 1024 }); }
    finally { projectedConfig?.cleanup(); }
    if ("timedOut" in result && result.timedOut) {
      const message = (result.stderr || result.stdout || "Knip timed out.").trim();
      return { diagnostics: [], errors: [{ stage: "knip", message }], records: [workspaceToolStatusRecord({ executor, owner, status: "timed-out", kind: "repository", description: "Knip timed out; repository scope is incomplete.", error: { kind: "timeout", message, stdout: result.stdout ?? "", stderr: result.stderr ?? "" } })] };
    }
    if (result.signal || result.status === null || ![0, 1].includes(result.status)) throw new Error((result.stderr || result.stdout || `Knip terminated (${result.signal ?? result.status}).`).trim());
    const report = parseKnipJson(result.stdout ?? "");
    const selected = new Set([...(inventory.files ?? []).map(({ path: file }) => file), ...(inventory.assetFiles ?? [])]);
    const normalized = knipFindings(report, { root, ruleControls, ignores: tooling.ignores ?? [], version,
      includeUnmappedIssues: options.includeUnmappedIssues === true }, {
      includeFileFinding: selection ? (file) => {
        if (file === ".." || file.startsWith("../") || path.isAbsolute(file)) return true;
        if (selected.has(file)) return true;
        if (inventory.excluded?.some((entry) => typeof entry === "object" && entry !== null && "path" in entry && typeof entry.path === "string" &&
          "reason" in entry && ["gitignore", "configured-ignore", "conventional-output"].includes(String(entry.reason)) &&
          (file === entry.path || file.startsWith(`${entry.path}/`)))) return false;
        return selection.classify(file).visible;
      } : undefined,
    });
    const reportedOwners = new Set((report.issues ?? []).map((entry) => entry.file && workspaceOwnerForPath(root, inventory, path.resolve(root, entry.file))).filter((node) => !!node).map((node) => node.id));
    if (result.stderr?.includes("Configuration hints")) {
      const message = result.stderr.trim();
      return {
        diagnostics: normalized.diagnostics,
        errors: [{ stage: "knip", message }],
        records: [workspaceToolStatusRecord({ executor, owner, status: "failed", kind: "repository",
          description: "Knip found stale configuration hints.", error: { kind: "configuration", message } })],
        reportedOwners: [...reportedOwners].sort(),
      };
    }
    const records = [workspaceToolStatusRecord({ executor, owner, status: "completed", kind: "repository", coverage: "unknown", paths: [], description: `Knip ${version} completed in ${analysis.mode} mode using ${knipConfig}; its configured graph may include ignored files and JSON does not prove complete per-owner project coverage.` })];
    return { diagnostics: normalized.diagnostics, errors: [], records, reportedOwners: [...reportedOwners].sort() };
  } catch (error) {
    const message = workspaceToolErrorMessage(error);
    return { diagnostics: [], errors: [{ stage: "knip", message }], records: [workspaceToolStatusRecord({ executor, owner, status: "failed", kind: "repository", description: "Knip did not produce a valid result.", error: { kind: "execution", message } })] };
  }
}
