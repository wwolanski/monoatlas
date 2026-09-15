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

const COMMANDS = new Set([
  "check",
  "dead-code",
  "init",
  "inspect-rule",
  "lint",
  "repo",
  "rules",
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
  repoatlas rules [--full]      Print the public rule registry as JSON
  repoatlas inspect-rule <ID>   Print a rule's configuration API (JSON by default)
  repoatlas init                Create missing .repoatlas files

Options:
  --format text|json            Output format for diagnostics or inspect-rule
  --full                        Include full rule metadata with "rules"
  --help                        Show this help

Configuration:
  repoatlas init                Detect scopes and create .repoatlas/ with its own tsconfig
  paths.tests                   Optional dedicated test directory; use null if absent
  testing.roots                Mirrored or external test roots; multiple roots are supported
  paths.tsconfig                RepoAtlas-owned TS project; defaults to .repoatlas/tsconfig.json
  tools.typecheck.enabled       Disabled by default; enable RepoAtlas's own TypeScript check
  tools.typecheck.project       Defaults to paths.tsconfig; set only for a separate project
  tools.knip.project            Defaults to paths.tsconfig; independent from a root tsconfig
  tools.knip.directory          Optional monorepo package directory, e.g. client`);
}

function describeInitialization(scaffold, repositoryRoot) {
  if (scaffold.created.length === 0 && scaffold.updated?.length === 0) {
    return [
      ".repoatlas is already initialized; no files were overwritten.",
      "Existing config.yaml and tsconfig.json were preserved.",
      "If this repository was initialized by an older RepoAtlas version, set",
      "paths.tsconfig to .repoatlas/tsconfig.json and remove any duplicated",
      "tools.typecheck.project line unless a separate project is intentional.",
    ].join("\n");
  }

  const created = scaffold.created
    .map((name) => `.repoatlas/${name}`)
    .join(", ");
  const messages = scaffold.created.length
    ? [`Created ${created} in ${repositoryRoot}`]
    : [`Updated generated RepoAtlas defaults in ${repositoryRoot}`];
  if (scaffold.created.includes("config.yaml")) {
    messages.push(
      "Generated config.yaml from the detected source, package, feature, and test scopes.",
    );
  } else {
    messages.push("Kept the existing config.yaml; it was not overwritten.");
  }
  if (scaffold.created.includes("tsconfig.json")) {
    messages.push(
      "Created the independent RepoAtlas project .repoatlas/tsconfig.json.",
    );
  } else if (scaffold.updated?.includes("tsconfig.json")) {
    messages.push(
      "Updated the old generated .repoatlas/tsconfig.json with RepoAtlas's standalone baseline.",
    );
  } else {
    messages.push("Kept the existing .repoatlas/tsconfig.json; it was not overwritten.");
  }
  if (scaffold.updated?.includes("index.js")) {
    messages.push(
      "Updated the old generated no-op .repoatlas/index.js; custom files were not overwritten.",
    );
  }
  messages.push(
    "All paths are relative to the repository root. Typecheck is disabled by default: set tools.typecheck.enabled: true to run RepoAtlas's own project. A root tsconfig.json is not used automatically.",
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
  let full = false;
  const forwarded = [];
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--help" || argument === "-h") {
      return { command: "help", format, forwarded: [] };
    }
    if (argument === "--full" && command === "rules") {
      full = true;
      continue;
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
  return { command, format, full, forwarded };
}

function getRuleDiscovery(registry, { full = false } = {}) {
  return {
    apiVersion: "repoatlas.rule-discovery/v1",
    rules: collectRuleDefinitions(registry)
      .map(({ category, name, definition }) => ({
        id: definition.code,
        name,
        category,
        ...(full ? { definition } : { summary: definition.summary }),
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
        "this repository does not have. `repoatlas init` creates the independent " +
        "`.repoatlas/tsconfig.json`; typecheck is disabled until you set " +
        "`tools.typecheck.enabled: true`. The repository's root `tsconfig.json` " +
        "is ignored unless you explicitly configure another project.",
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
    full,
    forwarded,
  } = parseArguments(argv);
  if (command === "help") {
    printHelp(write);
    return { ok: true, command, diagnostics: [], errors: [] };
  }
  if (command === "init") {
    const scaffold = ensureCustomRulesScaffold(repositoryRoot);
    write(describeInitialization(scaffold, repositoryRoot));
    return { ok: true, command, diagnostics: [], errors: [] };
  }
  if (command === "rules") {
    const registry = await loadDiscoveryRegistry(repositoryRoot);
    write(
      JSON.stringify(getRuleDiscovery(registry, { full }), null, 2),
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
        write: textWrite,
        ...(textWriteOutput ? { writeOutput: textWriteOutput } : {}),
      });
      lintResults.push(...lintResult.results);
    }
  }

  if (["check", "repo"].includes(command)) {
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
        }),
      diagnostics,
      errors,
      textWrite,
    );
  }

  if (format === "json") {
    write(
      JSON.stringify({
        command,
        diagnostics,
        errors,
        lint: lintResults,
        summary: diagnosticsSummary(diagnostics),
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
