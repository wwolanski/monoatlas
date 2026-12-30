import {
  ensureCustomRulesScaffold,
  proposeWorkspaceAdoption,
  syncWorkspace,
} from "@monoatlas/analyzer/workspace";

import type { CliResult, CommandOptions } from "#cli/cli-contract.types.js";
import { relativeReportPath } from "#cli/presentation/command-output.js";
import { isRecord } from "#cli/presentation/json-view.js";
import { writeJson } from "#cli/presentation/write-json.js";

type WorkspaceInput = Omit<CommandOptions, "root"> & { repositoryRoot: string; reportPath?: string };

function describeInitialization(scaffold: {
  created: string[]; updated?: string[]; packageScripts: string[];
  layout: { usesFallbackTsconfig: boolean; frontendProjects: string[]; packages?: string | null; unmanagedScopes: string[] };
}, repositoryRoot: string) {
  if (
    scaffold.created.length === 0 &&
    scaffold.updated?.length === 0 &&
    scaffold.packageScripts.length === 0
  ) {
    return [
      ".monoatlas is already initialized; no files were overwritten.",
      "Existing configuration and repository scripts were preserved.",
      !scaffold.layout.usesFallbackTsconfig
        ? `Configured frontend projects remain: ${scaffold.layout.frontendProjects.join(", ")}.`
        : "The fallback .monoatlas/tsconfig.json remains active because no frontend project was detected.",
    ].join("\n");
  }

  const created = scaffold.created
    .map((name) => `.monoatlas/${name}`)
    .join(", ");
  const messages = scaffold.created.length
    ? [`Created ${created} in ${repositoryRoot}`]
    : scaffold.updated?.length
      ? [`Updated generated MonoAtlas defaults in ${repositoryRoot}`]
      : [`Updated frontend package scripts in ${repositoryRoot}`];
  if (scaffold.created.includes("config.yaml")) {
    messages.push(
      "Generated config.yaml from the detected source, package, feature, and test scopes.",
    );
  } else {
    messages.push("Kept the existing config.yaml; it was not overwritten.");
  }
  if (scaffold.created.includes("tsconfig.json")) {
    messages.push(
      "No frontend tsconfig was found; created fallback .monoatlas/tsconfig.json.",
    );
  } else if (scaffold.updated?.includes("tsconfig.json")) {
    messages.push(
      "Updated the old generated .monoatlas/tsconfig.json with MonoAtlas's standalone baseline.",
    );
  } else {
    messages.push(
      !scaffold.layout.usesFallbackTsconfig
        ? `Using detected frontend TypeScript projects: ${scaffold.layout.frontendProjects.join(", ")}.`
        : "Kept the existing .monoatlas/tsconfig.json; it was not overwritten.",
    );
  }
  if (scaffold.created.includes("tsconfig.eslint.json")) {
    messages.push(
      "Created one .monoatlas/tsconfig.eslint.json for memory-efficient typed ESLint across detected scopes.",
    );
  }
  if (scaffold.updated?.includes("index.js")) {
    messages.push(
      "Updated the old generated no-op .monoatlas/index.js; custom files were not overwritten.",
    );
  }
  if (scaffold.updated?.includes(".gitignore")) {
    messages.push("Added CodeGraph source indexing opt-ins to .gitignore.");
  }
  if (scaffold.layout.packages) {
    messages.push(`Detected shared package scope: ${scaffold.layout.packages}.`);
  }
  if (scaffold.layout.unmanagedScopes.length > 0) {
    messages.push(
      `Detected but excluded from the frontend scope: ${scaffold.layout.unmanagedScopes.join(", ")}.`,
    );
  }
  if (scaffold.packageScripts.length > 0) {
    messages.push(
      `Added "check": "matlas check" to ${scaffold.packageScripts.join(", ")}.`,
    );
  }
  messages.push(
    "All paths are relative to the repository root. Existing tsconfig files stay in place because build tools, editors and test runners use them; MonoAtlas orchestrates them as the main checker.",
  );
  return messages.join("\n");
}

function formatAdoptionProposal(proposal: ReturnType<typeof proposeWorkspaceAdoption>) {
  const manager = proposal.inventory.packageManager;
  const managerName = isRecord(manager) && typeof manager.name === "string" ? manager.name : "unknown";
  const lines = [
    "MonoAtlas workspace adoption proposal",
    `Root: ${proposal.root}`,
    `Package manager: ${managerName}`,
    `Discovered workspaces: ${Object.keys(proposal.suggestedWorkspaces).length}`,
    "",
    "Review each workspace assignment before completing configuration:",
    ...Object.values(proposal.suggestedWorkspaces).map(({ root, packageName, workspacePatternMatch, assignment }) =>
      `- ${root} (${packageName ?? "unnamed"}; ${workspacePatternMatch ? "matches workspace patterns" : "outside workspace patterns"}; ${assignment?.kind ?? "role unassigned"}${assignment?.profile ? `/${assignment.profile}` : ""})`),
    "",
    "Required tasks:",
    ...proposal.tasks.map(({ message, workspace }) => `- ${workspace ? `${workspace}: ` : ""}${message}`),
    "",
  ];
  if (proposal.configCandidate) {
    lines.push("", "Canonical configuration candidate:", JSON.stringify(proposal.configCandidate, null, 2),
      "", "Configuration files:", ...Object.keys(proposal.configurationFiles ?? {}).map((file) => `- ${file}`),
      "", "Review these files before running matlas init. The proposal does not write files.");
  } else {
    lines.push("", "No configuration files were written. The configuration candidate remains incomplete until ownership declarations are reviewed.");
  }
  return lines.join("\n");
}

function runInit({ repositoryRoot, forwarded, format, write }: WorkspaceInput) {
  const proposalMode = forwarded.includes("--proposal");
  const allowed = new Set(["--proposal", "--no-install-scripts"]);
  const unknown = forwarded.filter((argument) => !allowed.has(argument));
  if (unknown.length > 0) {
    throw new Error(
      `Unknown matlas init option: ${unknown[0]}. Use --no-install-scripts to preserve package.json scripts.`,
    );
  }
  if (format !== undefined && !proposalMode) throw new Error("matlas init --format requires --proposal. Run matlas init --help for proposal output options.");
  if (proposalMode) {
    const proposal = proposeWorkspaceAdoption({ root: repositoryRoot });
    const result = { ...proposal, command: "init", ok: true };
    if (format === "json") writeJson(write, result);
    else write(formatAdoptionProposal(proposal));
    return { ok: true, command: "init", diagnostics: [], errors: [], proposal };
  }
  const scaffold = ensureCustomRulesScaffold(repositoryRoot, {
    installScripts: !forwarded.includes("--no-install-scripts"),
  });
  write(describeInitialization(scaffold, repositoryRoot));
  write("Repository checks: matlas check");
  write("CLI reference: .monoatlas/AGENTS.md");
  return { ok: true, command: "init", diagnostics: [], errors: [] };
}

function runSync({ repositoryRoot, forwarded, format, reportPath, write }: WorkspaceInput) {
  const unknown = forwarded.filter((argument) => argument !== "--dry-run");
  if (unknown.length > 0) {
    throw new Error(`Unknown matlas sync option: ${unknown[0]}. Usage: matlas sync [--dry-run] [--format text|json]`);
  }
  const dryRun = forwarded.includes("--dry-run");
  const relative = reportPath && !dryRun ? relativeReportPath(reportPath, repositoryRoot) : undefined;
  if (relative?.startsWith(".monoatlas/") && syncWorkspace(repositoryRoot, { dryRun: true }).files.includes(relative)) {
    throw new Error(`--output conflicts with a file managed by sync: ${reportPath}`);
  }
  const sync = syncWorkspace(repositoryRoot, { dryRun });
  if (format === "json") {
    writeJson(write, { command: "sync", ...sync });
  } else {
    write(
      sync.changes.length
        ? `${sync.dryRun ? "Planned" : "Applied"} ${sync.changes.length} MonoAtlas configuration changes in ${repositoryRoot}:`
        : `MonoAtlas configuration is up to date in ${repositoryRoot}.`,
    );
    for (const change of sync.changes) {
      if (change.action === "format") {
        write(`  ${change.file} (configuration layout)`);
        continue;
      }
      write(
        `  ${change.file}${change.field ? `: ${change.field}` : " (create)"}\n    ${JSON.stringify("before" in change ? change.before : undefined) ?? "missing"} -> ${JSON.stringify(change.after) ?? "removed"}`,
      );
    }
    if (sync.baselineMissing) {
      write("No previous discovery snapshot: sync preserves existing settings, fills missing scopes and adds discovered entries.");
    }
    if (sync.preserved.length) {
      write(`Preserved configured values in: ${sync.preserved.map(({ file, field }) => `${file}:${field}`).join(", ")}.`);
      for (const entry of sync.preserved.filter((item) => item.reason === "removed-workspace-config-preserved")) {
        write(`Workspace "${entry.workspace}" is no longer discovered, but its edited configuration remains in ${entry.file}. Review this scope and remove its entry if the package was intentionally removed.`);
      }
    }
    if (sync.files.includes(".monoatlas/sync-state.json")) {
      write(`${sync.dryRun ? "Would save" : "Saved"} discovery history in .monoatlas/sync-state.json; keep it versioned for future synchronization.`);
    }
  }
  return { ok: true, command: "sync", diagnostics: [], errors: [], sync };
}

export function runWorkspaceCommand({
  command,
  repositoryRoot,
  forwarded,
  format,
  reportPath,
  write,
}: WorkspaceInput & { command: string }): CliResult | null {
  if (command === "init") {
    return runInit({ repositoryRoot, forwarded, format, write });
  }
  if (command === "sync") {
    return runSync({ repositoryRoot, forwarded, format, reportPath, write });
  }
  return null;
}
