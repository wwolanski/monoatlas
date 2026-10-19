#!/usr/bin/env node

import fs, { realpathSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  diagnosticsSummary,
  formatDiagnostic,
} from "#src/core/diagnostic.js";
import { runLint } from "#src/cli/repoatlas-lint.mjs";
import { loadConfig } from "#src/config/load-config.js";
import { checkFileLines } from "#src/providers/file-lines.js";
import { checkSourceDirectory } from "#src/providers/source-directory.js";
import { runKnip } from "#src/providers/knip.js";
import { runTypecheck } from "#src/providers/typecheck.js";
import { checkTestOnlyPublicExports } from "#src/providers/test-only-public-exports.js";
import {
  formatRuleInspection,
  collectRuleDefinitions,
  inspectRule,
  lintMessageRegistry,
  mergeRuleRegistries,
  validateRuleConfiguration,
} from "#src/registry/index.js";
import { validateRepositoryLayout } from "#src/config/validate-layout.js";
import {
  ensureCustomRulesScaffold,
  loadWorkspaceCustomization,
} from "#src/workspace/workspace.js";
import { resolveRepositoryRoot } from "#src/workspace/repository-root.js";
import { syncWorkspace } from "#src/workspace/sync-workspace.js";
import { runArchitectureCommand } from "#src/cli/architecture-commands.js";
import { checkReferenceStructure } from "#src/providers/reference-structure.js";

const COMMANDS = new Set([
  "check",
  "dead-code",
  "init",
  "inspect-rule",
  "lint",
  "repo",
  "rules",
  "sync",
  "seed",
  "reference",
  "decisions",
  "typecheck",
]);

function printHelp(write) {
  write(`RepoAtlas repository quality orchestration

Usage:
  repoatlas [check]             Run enabled lint, repository, typecheck and Knip layers
  repoatlas lint [eslint args]  Run ESLint
  repoatlas repo                Run native and repository-defined checks
  repoatlas typecheck           Run TypeScript with noEmit
  repoatlas dead-code           Run Knip project analysis
  repoatlas rules               Print rule IDs and summaries as JSON
  repoatlas inspect-rule <ID>   Print a rule's configuration API (example: 'repoatlas inspect-rule ARCH-020')
  repoatlas init                Detect the frontend and create missing .repoatlas files
  repoatlas sync                Refresh detected scopes, TS projects and Knip workspaces
  repoatlas seed                Create a feature-layered frontend foundation in the current directory
  repoatlas reference           Show the configured reference structure (defaults when no profile is selected)
  repoatlas decisions           Discover supported architectural decisions and optional extensions

Options:
  --format text|json            Output format for diagnostics or inspect-rule
  --no-install-scripts          Do not add a missing package.json "check" script during init
  --dry-run                     Preview sync or seed changes without writing any files
  --feature NAME                Feature name for seed/reference (default: example)
  --api-style flat|read-write|dto  API organization for seed/reference
  --ui-style flat|split         UI organization for seed/reference
  --http-client shared|feature  HTTP transport ownership for seed/reference
  --layer ROLE=NAME             Rename a layer in seed/reference; repeat for several roles
  --architecture-version 1|2    Select legacy variants or decision composition
  --blueprint ID                Starting blueprint for decision composition (v2)
  --decision ID=OPTION          Select an architectural decision (v2); repeat for different IDs
  --extension ID=true|false     Enable or disable an optional capability (v2)
  --schema                      Print the v2 architecture JSON Schema with decisions
  --help                        Show this help

Configuration:
  repoatlas init                Detect scopes, TypeScript projects and workspace boundaries
  paths.tests                   Optional dedicated test directory; use null if absent
  testing.roots                Mirrored or external test roots; multiple roots are supported
  paths.tsconfig                Primary production TS project used by type-locality
  typescript.lintProject        Single generated project used by typed ESLint
  typescript.projects           Detected frontend and shared-package projects
  tools.typecheck.projects      Frontend and package projects checked by RepoAtlas
  tools.knip.project            auto for per-workspace TS discovery, or an explicit project
  tools.knip.directory          Optional monorepo package directory, e.g. client`);
}

function describeInitialization(scaffold, repositoryRoot) {
  if (
    scaffold.created.length === 0 &&
    scaffold.updated?.length === 0 &&
    scaffold.packageScripts.length === 0
  ) {
    return [
      ".repoatlas is already initialized; no files were overwritten.",
      "Existing configuration and repository scripts were preserved.",
      !scaffold.layout.usesFallbackTsconfig
        ? `Configured frontend projects remain: ${scaffold.layout.frontendProjects.join(", ")}.`
        : "The fallback .repoatlas/tsconfig.json remains active because no frontend project was detected.",
    ].join("\n");
  }

  const created = scaffold.created
    .map((name) => `.repoatlas/${name}`)
    .join(", ");
  const messages = scaffold.created.length
    ? [`Created ${created} in ${repositoryRoot}`]
    : scaffold.updated?.length
      ? [`Updated generated RepoAtlas defaults in ${repositoryRoot}`]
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
      "No frontend tsconfig was found; created fallback .repoatlas/tsconfig.json.",
    );
  } else if (scaffold.updated?.includes("tsconfig.json")) {
    messages.push(
      "Updated the old generated .repoatlas/tsconfig.json with RepoAtlas's standalone baseline.",
    );
  } else {
    messages.push(
      !scaffold.layout.usesFallbackTsconfig
        ? `Using detected frontend TypeScript projects: ${scaffold.layout.frontendProjects.join(", ")}.`
        : "Kept the existing .repoatlas/tsconfig.json; it was not overwritten.",
    );
  }
  if (scaffold.created.includes("tsconfig.eslint.json")) {
    messages.push(
      "Created one .repoatlas/tsconfig.eslint.json for memory-efficient typed ESLint across detected scopes.",
    );
  }
  if (scaffold.updated?.includes("index.js")) {
    messages.push(
      "Updated the old generated no-op .repoatlas/index.js; custom files were not overwritten.",
    );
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
      `Added "check": "repoatlas check" to ${scaffold.packageScripts.join(", ")}.`,
    );
  }
  messages.push(
    "All paths are relative to the repository root. Existing tsconfig files stay in place because build tools, editors and test runners use them; RepoAtlas orchestrates them as the main checker.",
  );
  return messages.join("\n");
}

function parseArguments(argv) {
  const args = [...argv];
  if (args[0] && !args[0].startsWith("-") && !COMMANDS.has(args[0])) {
    throw new Error(`Unknown RepoAtlas command: ${args[0]}`);
  }
  const command = args[0] && COMMANDS.has(args[0]) ? args.shift() : "check";
  let format;
  const forwarded = [];
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--help" || argument === "-h") {
      return { command: "help", format, forwarded: [] };
    }
    if (argument === "--format") {
      format = args[index + 1];
      index += 1;
      continue;
    }
    if (argument.startsWith("--format=")) {
      format = argument.slice("--format=".length);
      continue;
    }
    forwarded.push(argument);
  }
  if (format !== undefined && !["text", "json"].includes(format)) {
    throw new Error('--format must be either "text" or "json"');
  }
  return { command, format, forwarded };
}

function getRuleDiscovery(registry) {
  return {
    apiVersion: "repoatlas.rule-discovery/v1",
    rules: collectRuleDefinitions(registry)
      .map(({ definition }) => ({
        id: definition.code,
        summary: definition.summary,
      }))
      .sort((left, right) => left.id.localeCompare(right.id)),
  };
}

async function loadDiscoveryRegistry(repositoryRoot) {
  const extensionEntry = path.join(repositoryRoot, ".repoatlas/index.js");
  if (!fs.existsSync(extensionEntry)) return lintMessageRegistry;
  const { extension } = await loadWorkspaceCustomization(repositoryRoot);
  return mergeRuleRegistries(lintMessageRegistry, extension.registry);
}

function outputDiagnostics(diagnostics, format, write) {
  if (format === "json") {
    write(JSON.stringify({ diagnostics, summary: diagnosticsSummary(diagnostics) }));
    return;
  }
  for (const diagnostic of diagnostics) {
    write(`\n${formatDiagnostic(diagnostic)}`);
  }
  const summary = diagnosticsSummary(diagnostics);
  write(
    `\n${summary.problems} provider problem${summary.problems === 1 ? "" : "s"} ` +
      `(${summary.errors} errors, ${summary.warnings} warnings, ${summary.info} info)`,
  );
}

function providerStage(name, run, diagnostics, errors, write) {
  if (write) write(`\n=== ${name} ===`);
  try {
    diagnostics.push(...run());
  } catch (error) {
    errors.push({ stage: name, message: error instanceof Error ? error.message : String(error) });
  }
}

function configurationFailure({ command, root, format, issues, write }) {
  const errors = issues.map((issue) => ({
    stage: "configuration",
    field: issue.field,
    message: issue.message,
    ...(issue.hint ? { hint: issue.hint } : {}),
  }));

  if (format === "json") {
    write(
      JSON.stringify({
        command,
        diagnostics: [],
        errors,
        lint: [],
        summary: diagnosticsSummary([]),
      }),
    );
  } else {
    write("\n=== configuration ===");
    write(`RepoAtlas configuration is invalid for \"${command}\".`);
    write(`Repository root: ${root}`);
    for (const issue of issues) {
      write(
        `\nERROR ${issue.field}\n${issue.message}` +
          (issue.hint ? `\nHint: ${issue.hint}` : ""),
      );
    }
    write(
      "\nEdit .repoatlas/config.yaml: `paths` describe your repository layout, " +
        "while `tools` select the projects used by individual providers. " +
        "Use null for an optional features, packages, or tests directory that " +
        "this repository does not have. `repoatlas init` adopts detected frontend " +
        "TypeScript projects for typed ESLint and typecheck; it creates " +
        "`.repoatlas/tsconfig.json` only as a fallback when none exists.",
    );
  }

  return {
    ok: false,
    command,
    diagnostics: [],
    errors,
    lintResults: [],
  };
}

function workspaceLoadIssue(error, repositoryRoot) {
  const message = error instanceof Error ? error.message : String(error);
  if (!message.includes("Cannot find package 'repoatlas")) {
    return {
      field: ".repoatlas/index.js",
      message,
    };
  }

  return {
    field: ".repoatlas/index.js",
    message:
      `${message}\n` +
      "The repository extension is loaded from the repository root, so Node " +
      "must be able to resolve the RepoAtlas package from that root.",
    hint:
      `Run \`npm link repoatlas --no-save\` from \`${repositoryRoot}\` (not from a nested package such as \`client/\`), then run RepoAtlas again.`,
  };
}

export async function runRepoAtlas({
  root = process.cwd(),
  argv = process.argv.slice(2),
  write = (message) => console.log(message),
  writeOutput,
} = {}) {
  const repositoryRoot = resolveRepositoryRoot(root);
  const {
    command,
    format: requestedFormat,
    forwarded,
  } = parseArguments(argv);
  if (command === "help") {
    printHelp(write);
    return { ok: true, command, diagnostics: [], errors: [] };
  }
  if (["seed", "reference", "decisions"].includes(command)) {
    return runArchitectureCommand({ command, root, repositoryRoot, forwarded, format: requestedFormat, write });
  }
  if (command === "init") {
    const allowed = new Set(["--no-install-scripts"]);
    const unknown = forwarded.filter((argument) => !allowed.has(argument));
    if (unknown.length > 0) {
      throw new Error(
        `Unknown repoatlas init option: ${unknown[0]}. Use --no-install-scripts to preserve package.json scripts.`,
      );
    }
    const scaffold = ensureCustomRulesScaffold(repositoryRoot, {
      installScripts: !forwarded.includes("--no-install-scripts"),
    });
    write(describeInitialization(scaffold, repositoryRoot));
    return { ok: true, command, diagnostics: [], errors: [] };
  }
  if (command === "sync") {
    const unknown = forwarded.filter((argument) => argument !== "--dry-run");
    if (unknown.length > 0) {
      throw new Error(`Unknown repoatlas sync option: ${unknown[0]}. Usage: repoatlas sync [--dry-run] [--format text|json]`);
    }
    const sync = syncWorkspace(repositoryRoot, { dryRun: forwarded.includes("--dry-run") });
    if (requestedFormat === "json") {
      write(JSON.stringify({ command, ...sync }));
    } else {
      write(sync.changes.length
        ? `${sync.dryRun ? "Planned" : "Applied"} ${sync.changes.length} RepoAtlas configuration changes in ${repositoryRoot}:`
        : `RepoAtlas configuration is up to date in ${repositoryRoot}.`);
      for (const change of sync.changes) {
        write(`  ${change.file}${change.field ? `: ${change.field}` : " (create)"}\n    ${JSON.stringify(change.before) ?? "missing"} -> ${JSON.stringify(change.after) ?? "removed"}`);
      }
      if (sync.legacy) {
        write("No previous discovery snapshot: sync preserves existing settings, fills missing scopes and adds discovered entries.");
      }
      if (sync.preserved.length) {
        write(`Preserved configured values in: ${sync.preserved.map(({ file, field }) => `${file}:${field}`).join(", ")}.`);
      }
      if (sync.files.includes(".repoatlas/sync-state.json")) {
        write(`${sync.dryRun ? "Would save" : "Saved"} discovery history in .repoatlas/sync-state.json; keep it versioned for future synchronization.`);
      }
    }
    return { ok: true, command, diagnostics: [], errors: [], sync };
  }
  if (command === "rules") {
    if (forwarded.length > 0) {
      throw new Error(
        "Usage: repoatlas rules. Use repoatlas inspect-rule <ID> for full rule metadata.",
      );
    }
    const registry = await loadDiscoveryRegistry(repositoryRoot);
    write(
      JSON.stringify(getRuleDiscovery(registry), null, 2),
    );
    return { ok: true, command, diagnostics: [], errors: [] };
  }
  if (command === "inspect-rule") {
    if (forwarded.length !== 1) {
      throw new Error("Usage: repoatlas inspect-rule <ID> [--format json|text]");
    }
    const registry = await loadDiscoveryRegistry(repositoryRoot);
    const inspection = inspectRule(registry, forwarded[0]);
    const format = requestedFormat ?? "json";
    write(
      format === "text"
        ? formatRuleInspection(inspection)
        : JSON.stringify(inspection, null, 2),
    );
    return { ok: true, command, diagnostics: [], errors: [], inspection };
  }

  ensureCustomRulesScaffold(repositoryRoot);

  let config;
  try {
    config = loadConfig(repositoryRoot);
  } catch (error) {
    const format = requestedFormat ?? "text";
    return configurationFailure({
      command,
      root: repositoryRoot,
      format,
      issues: [
        {
          field: ".repoatlas/config.yaml",
          message: error instanceof Error ? error.message : String(error),
        },
      ],
      write,
    });
  }

  const format = requestedFormat ?? config.tools.output.format;
  const layoutIssues = validateRepositoryLayout(config, { command });
  if (layoutIssues.length > 0) {
    return configurationFailure({
      command,
      root: repositoryRoot,
      format,
      issues: layoutIssues,
      write,
    });
  }

  let workspace;
  try {
    workspace = await loadWorkspaceCustomization(repositoryRoot);
  } catch (error) {
    return configurationFailure({
      command,
      root: repositoryRoot,
      format,
      issues: [workspaceLoadIssue(error, repositoryRoot)],
      write,
    });
  }
  try {
    const registry = mergeRuleRegistries(
      lintMessageRegistry,
      workspace.extension.registry,
    );
    validateRuleConfiguration(registry, config.rules);
  } catch (error) {
    return configurationFailure({
      command,
      root: repositoryRoot,
      format,
      issues: [
        {
          field: ".repoatlas/config.yaml",
          message: error instanceof Error ? error.message : String(error),
        },
      ],
      write,
    });
  }
  const diagnostics = [];
  const errors = [];
  const lintResults = [];
  let combinedLintSummary = null;
  const textWrite = format === "text" ? write : () => {};
  const textWriteOutput =
    format === "text"
      ? writeOutput
      : () => {};

  if (["check", "lint", "repo"].includes(command)) {
    const shouldRunEslint = config.tools.eslint.enabled && command !== "repo";
    const shouldRunRepositoryChecks = command !== "lint";
    if (!shouldRunEslint && !shouldRunRepositoryChecks) {
      textWrite("\n=== eslint (disabled) ===");
    } else {
      const eslintArgs =
        command === "lint"
          ? ["--eslint-only", ...forwarded]
          : !shouldRunEslint
            ? ["--checks-only"]
            : forwarded;
      const lintResult = runLint({
        root: repositoryRoot,
        maxOldSpaceSizeMb: config.tools.eslint.maxOldSpaceSizeMb,
        eslintArgs,
        extensionChecks: workspace.extension.checks,
        ruleControls: config.rules,
        includeOutput: format === "json",
        write: textWrite,
        ...(textWriteOutput ? { writeOutput: textWriteOutput } : {}),
      });
      lintResults.push(...lintResult.results);
      combinedLintSummary = lintResult.combinedSummary;
    }
  }

  if (["check", "repo"].includes(command)) {
    providerStage("reference-structure", () => checkReferenceStructure(config), diagnostics, errors, textWrite);
    providerStage(
      "source-directory",
      () =>
        checkSourceDirectory({
          root: repositoryRoot,
          defaultDirectory: config.paths.source,
          ruleControls: config.rules,
        }),
      diagnostics,
      errors,
      textWrite,
    );
    providerStage(
      "file-lines",
      () =>
        checkFileLines({
          root: repositoryRoot,
          ignores: config.ignores,
          ruleControls: config.rules,
        }),
      diagnostics,
      errors,
      textWrite,
    );
    providerStage(
      "test-public-api",
      () =>
        checkTestOnlyPublicExports({
          root: repositoryRoot,
          paths: config.paths,
          testing: config.testing,
          alias: config.alias,
          ignores: config.ignores,
          ruleControls: config.rules,
        }),
      diagnostics,
      errors,
      textWrite,
    );
  }

  if (
    config.tools.typecheck.enabled &&
    ["check", "typecheck"].includes(command)
  ) {
    providerStage(
      "typecheck",
      () =>
        runTypecheck({
          root: repositoryRoot,
          project: config.tools.typecheck.project,
          projects: config.tools.typecheck.projects,
          ruleControls: config.rules,
        }),
      diagnostics,
      errors,
      textWrite,
    );
  }

  if (config.tools.knip.enabled && ["check", "dead-code"].includes(command)) {
    providerStage(
      "dead-code",
      () =>
        runKnip({
          root: repositoryRoot,
          config: config.tools.knip.config,
          directory: config.tools.knip.directory,
          project: config.tools.knip.project,
          ruleControls: config.rules,
          ignores: config.ignores,
        }),
      diagnostics,
      errors,
      textWrite,
    );
  }

  if (format === "json") {
    const providerSummary = diagnosticsSummary(diagnostics);
    const summary = combinedLintSummary
      ? {
          problems: providerSummary.problems + combinedLintSummary.problems,
          errors: providerSummary.errors + combinedLintSummary.errors,
          warnings: providerSummary.warnings + combinedLintSummary.warnings,
          info: providerSummary.info,
        }
      : providerSummary;
    write(
      JSON.stringify({
        command,
        diagnostics,
        errors,
        lint: lintResults,
        summary,
        providerSummary,
      }),
    );
  } else {
    outputDiagnostics(diagnostics, format, write);
    for (const error of errors) write(`\nERROR ${error.stage}\n${error.message}`);
  }

  const hasErrors = diagnostics.some(
    (diagnostic) => diagnostic.severity === "error",
  );
  return {
    ok:
      !hasErrors &&
      errors.length === 0 &&
      lintResults.every((result) => result.status === 0),
    command,
    diagnostics,
    errors,
    lintResults,
  };
}

const isDirectExecution =
  process.argv[1] &&
  import.meta.url ===
    pathToFileURL(realpathSync(path.resolve(process.argv[1]))).href;

if (isDirectExecution) {
  runRepoAtlas().then(
    (result) => {
      if (!result.ok) process.exitCode = 1;
    },
    (error) => {
      console.error(
        `RepoAtlas failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      process.exitCode = 1;
    },
  );
}
