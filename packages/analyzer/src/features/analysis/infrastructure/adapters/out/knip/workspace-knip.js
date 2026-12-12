import fs from "node:fs";
import path from "node:path";

import { KNIP_NO_TSCONFIG, KNIP_UNMAPPED_ISSUE_TYPES, normalizeKnipAnalysis, normalizeKnipReport, parseKnipJson, resolveKnipRuntime } from "#src/features/analysis/infrastructure/adapters/out/knip/knip.js";
import {
  invokeWorkspaceTool, workspaceOwnerForPath, workspaceToolConfig, workspaceToolErrorMessage,
  workspaceToolRequireFrom, workspaceToolStatusRecord,
} from "#src/features/repository/infrastructure/adapters/out/workspace-tool-support.js";

export function runWorkspaceKnip(root, config, inventory, timeoutMs, invoke = invokeWorkspaceTool) {
  const tooling = workspaceToolConfig(config);
  const options = tooling.tools?.knip ?? {};
  const owner = { kind: "repository" };
  const executor = { provider: "knip", integration: "cli", rule: "knip" };
  const configurationFailure = (message) => ({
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
    if (result.timedOut) {
      const message = (result.stderr || result.stdout || "Knip timed out.").trim();
      return { diagnostics: [], errors: [{ stage: "knip", message }], records: [workspaceToolStatusRecord({ executor, owner, status: "timed-out", kind: "repository", description: "Knip timed out; repository scope is incomplete.", error: { kind: "timeout", message, stdout: result.stdout ?? "", stderr: result.stderr ?? "" } })] };
    }
    if (result.signal || ![0, 1].includes(result.status)) throw new Error((result.stderr || result.stdout || `Knip terminated (${result.signal ?? result.status}).`).trim());
    const report = parseKnipJson(result.stdout ?? "");
    const normalized = normalizeKnipReport(report, { root, ruleControls, ignores: tooling.ignores ?? [], version,
      includeUnmappedIssues: options.includeUnmappedIssues === true });
    const reportedOwners = new Set((report.issues ?? []).map((entry) => entry.file && workspaceOwnerForPath(root, inventory, path.resolve(root, entry.file))).filter(Boolean).map((node) => node.id));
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
    const records = [workspaceToolStatusRecord({ executor, owner, status: "completed", kind: "repository", coverage: "unknown", paths: [], description: `Knip ${version} completed in ${analysis.mode} mode using ${knipConfig}; JSON provides issue locations but does not prove complete per-owner project coverage.` })];
    return { diagnostics: normalized.diagnostics, errors: [], records, reportedOwners: [...reportedOwners].sort() };
  } catch (error) {
    const message = workspaceToolErrorMessage(error);
    return { diagnostics: [], errors: [{ stage: "knip", message }], records: [workspaceToolStatusRecord({ executor, owner, status: "failed", kind: "repository", description: "Knip did not produce a valid result.", error: { kind: "execution", message } })] };
  }
}
