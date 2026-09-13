#!/usr/bin/env node

import { realpathSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  diagnosticsSummary,
  formatDiagnostic,
} from "../core/diagnostic.js";
import { runLint } from "./repoatlas-lint.mjs";
import { loadConfig } from "../config/load-config.js";
import { checkFileLines } from "../providers/file-lines.js";
import { runKnip } from "../providers/knip.js";
import { runTypecheck } from "../providers/typecheck.js";
import { lintMessageRegistry } from "../registry/index.js";
import { validateRepositoryLayout } from "../config/validate-layout.js";
import {
  ensureCustomRulesScaffold,
  loadWorkspaceCustomization,
} from "../workspace/workspace.js";
import { resolveRepositoryRoot } from "../workspace/repository-root.js";

const COMMANDS = new Set([
  "check",
  "dead-code",
  "init",
  "lint",
  "repo",
  "rules",
  "typecheck",
]);

function printHelp(write) {
  write(`RepoAtlas repository quality orchestration

Usage:
  repoatlas [check]             Run lint, repository checks, tsc and Knip
  repoatlas lint [eslint args]  Run ESLint
  repoatlas repo                Run native and repository-defined checks
  repoatlas typecheck           Run TypeScript with noEmit
  repoatlas dead-code           Run Knip project analysis
  repoatlas rules [--full]      Print the public rule registry as JSON
  repoatlas init                Create missing .repoatlas files

Options:
  --format text|json            Diagnostic output format
  --full                        Include full rule metadata with "rules"
  --help                        Show this help`);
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

function getCompactRuleRegistry(registry) {
  return Object.fromEntries(
    Object.values(registry).flatMap((messages) =>
      Object.entries(messages).map(([name, definition]) => [
        name,
        {
          code: definition.code,
          summary: definition.summary,
        },
      ]),
    ),
  );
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
      write(`\nERROR ${issue.field}\n${issue.message}`);
    }
    write(
      "\nUpdate .repoatlas/config.yaml so every configured path points to " +
        "the intended location. Use null for an optional features, packages, " +
        "or tests directory that this repository does not have.",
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
    write(
      scaffold.created.length > 0
        ? `Created ${scaffold.created.map((name) => `.repoatlas/${name}`).join(", ")} in ${repositoryRoot}\nReview .repoatlas/config.yaml; all paths are relative to this repository root.`
        : ".repoatlas is already initialized; no files were overwritten.",
    );
    return { ok: true, command, diagnostics: [], errors: [] };
  }
  if (command === "rules") {
    write(
      JSON.stringify(
        full ? lintMessageRegistry : getCompactRuleRegistry(lintMessageRegistry),
        null,
        2,
      ),
    );
    return { ok: true, command, diagnostics: [], errors: [] };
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

  const workspace = await loadWorkspaceCustomization(repositoryRoot);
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
          project: config.tools.typecheck.project,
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
