import fs from "node:fs";
import path from "node:path";

import { normalizeKnipReport } from "#src/infrastructure/knip/knip.js";
import {
  invokeWorkspaceTool, workspaceOwnerForPath, workspaceToolConfig, workspaceToolErrorMessage,
  workspaceToolRequireFrom, workspaceToolStatusRecord,
} from "#src/infrastructure/repository/workspace-tool-support.js";

export function runWorkspaceKnip(root, config, inventory, timeoutMs) {
  const tooling = workspaceToolConfig(config);
  const options = tooling.tools?.knip ?? {};
  const owner = { kind: "repository" };
  const executor = { provider: "knip", integration: "cli", rule: "knip" };
  if (options.enabled === false) return { diagnostics: [], errors: [], records: [{ executor, owner, status: "disabled", scope: { kind: "repository", paths: [], projects: [], coverage: "unknown", description: "Knip is disabled." } }] };
  const knipConfig = options.config ?? ".repoatlas/knip.json";
  const absoluteConfig = path.resolve(root, knipConfig);
  if (!fs.existsSync(absoluteConfig)) {
    const message = `Knip config "${knipConfig}" could not be found at "${absoluteConfig}".`;
    return { diagnostics: [], errors: [{ stage: "knip", message }], records: [workspaceToolStatusRecord({ executor, owner, status: "failed", kind: "repository", description: message, error: { kind: "configuration", message } })] };
  }
  try {
    const require = workspaceToolRequireFrom(import.meta.url);
    const packagePath = require.resolve("knip/package.json");
    const manifest = JSON.parse(fs.readFileSync(packagePath, "utf8"));
    const bin = path.resolve(path.dirname(packagePath), typeof manifest.bin === "string" ? manifest.bin : manifest.bin.knip);
    const ruleControls = tooling.rules ?? {};
    // Native v2 workspace graph owns DEPS-003/005; Knip must not duplicate them.
    const issueTypes = ["files", "exports", "types", "enumMembers", "duplicates", "dependencies", "devDependencies", "unresolved"];
    const args = [bin, "--reporter", "json", "--no-progress", "--include", issueTypes.join(","), "--config", absoluteConfig];
    if (options.directory) args.push("--directory", options.directory);
    if (options.project && options.project !== "auto") args.push("--tsConfig", options.project);
    const result = invokeWorkspaceTool(process.execPath, args, { root, timeoutMs, maxBuffer: 32 * 1024 * 1024 });
    if (result.timedOut) {
      const message = (result.stderr || result.stdout || "Knip timed out.").trim();
      return { diagnostics: [], errors: [{ stage: "knip", message }], records: [workspaceToolStatusRecord({ executor, owner, status: "timed-out", kind: "repository", description: "Knip timed out; repository scope is incomplete.", error: { kind: "timeout", message, stdout: result.stdout ?? "", stderr: result.stderr ?? "" } })] };
    }
    if (result.signal || ![0, 1].includes(result.status)) throw new Error((result.stderr || result.stdout || `Knip terminated (${result.signal ?? result.status}).`).trim());
    const report = JSON.parse(result.stdout ?? "");
    const normalized = normalizeKnipReport(report, { root, ruleControls, ignores: tooling.ignores ?? [], version: manifest.version });
    const reportedOwners = new Set((report.issues ?? []).map((entry) => entry.file && workspaceOwnerForPath(root, inventory, path.resolve(root, entry.file))).filter(Boolean).map((node) => node.id));
    const records = [workspaceToolStatusRecord({ executor, owner, status: "completed", kind: "repository", coverage: "unknown", paths: [], description: "Knip completed; JSON provides issue locations but does not prove complete per-owner project coverage." })];
    return { diagnostics: normalized.diagnostics, errors: [], records, reportedOwners: [...reportedOwners].sort() };
  } catch (error) {
    const message = workspaceToolErrorMessage(error);
    return { diagnostics: [], errors: [{ stage: "knip", message }], records: [workspaceToolStatusRecord({ executor, owner, status: "failed", kind: "repository", description: "Knip did not produce a valid result.", error: { kind: "execution", message } })] };
  }
}
