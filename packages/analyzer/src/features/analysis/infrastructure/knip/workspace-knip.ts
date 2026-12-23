import fs from "node:fs";
import path from "node:path";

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
    const args = [bin, "--reporter", "json", "--no-progress", "--include", issueTypes.join(","), "--config", absoluteConfig];
    const selection = tooling.respectGitignore === false ? null : inventory.repositorySelection ?? observeRepositorySelection(root, {
      respectGitignore: true, requiredPaths: inventory.files?.map(({ path: file }) => file),
    });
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
    const result = invoke(process.execPath, args, { root, timeoutMs, maxBuffer: 32 * 1024 * 1024 });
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
