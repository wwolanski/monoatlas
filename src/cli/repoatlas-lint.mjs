#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { shouldUseColor } from "#src/checks/type-locality.mjs";
import {
  validateExtensionChecks,
} from "#src/checks/run-extension-check.mjs";
import { isRuleEnabled } from "#src/config/rule-controls.js";
import { loadConfig } from "#src/config/load-config.js";
import { validateRepositoryLayout } from "#src/config/validate-layout.js";
import { loadWorkspaceCustomization } from "#src/workspace/workspace.js";
import { resolveRepositoryRoot } from "#src/workspace/repository-root.js";

const ANSI_PATTERN = /\u001B\[[0-9;]*m/g;
const SUMMARY_PATTERN =
  /✖\s+(\d+)\s+problems?\s+\((\d+)\s+errors?,\s+(\d+)\s+warnings?\)/g;

export function parseProblemSummary(output) {
  const matches = [
    ...output.replaceAll(ANSI_PATTERN, "").matchAll(SUMMARY_PATTERN),
  ];
  const match = matches.at(-1);
  if (!match) return null;
  return {
    problems: Number(match[1]),
    errors: Number(match[2]),
    warnings: Number(match[3]),
  };
}

export function formatCombinedSummary(
  { problems, errors, warnings },
  color = shouldUseColor(),
) {
  const summary = `✖ ${problems} problem${problems === 1 ? "" : "s"} (${errors} error${errors === 1 ? "" : "s"}, ${warnings} warning${warnings === 1 ? "" : "s"})`;
  return color ? `\u001B[1;31m${summary}\u001B[22;39m` : summary;
}

export function resolveEslintBin() {
  const require = createRequire(import.meta.url);
  try {
    return require.resolve("eslint/bin/eslint.js");
  } catch (error) {
    if (error?.code !== "ERR_PACKAGE_PATH_NOT_EXPORTED") throw error;
    const eslintEntry = require.resolve("eslint");
    return path.resolve(path.dirname(eslintEntry), "../bin/eslint.js");
  }
}

export function resolveEslintConfig() {
  return fileURLToPath(new URL("../config/index.js", import.meta.url));
}

export function runLint({
  root = process.cwd(),
  eslintArgs = process.argv.slice(2),
  maxOldSpaceSizeMb = 1536,
  extensionChecks = [],
  ruleControls = {},
  execute = spawnSync,
  write = (message) => console.log(message),
  writeOutput = (output) => {
    if (!output) return;
    process.stdout.write(output);
  },
  environment = process.env,
  color = shouldUseColor({ stream: process.stdout, env: environment }),
  includeOutput = false,
} = {}) {
  const repositoryRoot = resolveRepositoryRoot(root);
  const checksOnly = eslintArgs.includes("--checks-only");
  const eslintOnly = eslintArgs.includes("--eslint-only");
  if (checksOnly && eslintOnly) {
    throw new Error("--checks-only and --eslint-only cannot be used together");
  }
  const forwardedEslintArgs = eslintArgs.filter(
    (argument) => !["--checks-only", "--eslint-only"].includes(argument),
  );
  if (
    forwardedEslintArgs.some(
      (argument) =>
        argument === "--config" ||
        argument === "-c" ||
        argument.startsWith("--config="),
    )
  ) {
    throw new Error(
      "RepoAtlas owns the ESLint configuration; configure it through .repoatlas instead of --config.",
    );
  }
  const childEnvironment =
    color && !("FORCE_COLOR" in environment)
      ? { ...environment, FORCE_COLOR: "1" }
      : environment;
  const checker = fileURLToPath(
    new URL("../checks/check-type-locality.mjs", import.meta.url),
  );
  const extensionChecker = fileURLToPath(
    new URL("../checks/run-extension-check.mjs", import.meta.url),
  );
  const validatedExtensionChecks = validateExtensionChecks(extensionChecks);
  const commands = [
    {
      name: "eslint",
      kind: "eslint",
      args: [
        ...(maxOldSpaceSizeMb === null
          ? []
          : [`--max-old-space-size=${maxOldSpaceSizeMb}`]),
        resolveEslintBin(),
        ".",
        "--config",
        resolveEslintConfig(),
        // Typed rules and import checks depend on other files. ESLint's
        // per-file cache cannot invalidate results when those dependencies change.
        "--max-warnings",
        "0",
        ...forwardedEslintArgs,
      ],
    },
    {
      name: "type-locality",
      kind: "check",
      args: [checker],
    },
    ...validatedExtensionChecks
      .filter((check) => isRuleEnabled(ruleControls, check.ruleId))
      .map((check) => ({
        name: check.name,
        kind: "check",
        args: [extensionChecker, check.name],
      })),
  ].filter(
    (command) =>
      (!checksOnly || command.kind === "check") &&
      (!eslintOnly || command.kind === "eslint"),
  );
  const results = [];
  const summaries = [];

  for (const command of commands) {
    write(`\n=== ${command.name} ===`);
    const result = execute(process.execPath, command.args, {
      cwd: repositoryRoot,
      encoding: "utf8",
      env: childEnvironment,
      maxBuffer: 16 * 1024 * 1024,
      stdio: ["inherit", "pipe", "pipe"],
    });
    if (result.error) throw result.error;
    writeOutput(result.stdout ?? "", "stdout");
    writeOutput(result.stderr ?? "", "stderr");
    const status = result.status ?? 1;
    const summary =
      parseProblemSummary(`${result.stdout ?? ""}\n${result.stderr ?? ""}`) ??
      (status === 0 ? { problems: 0, errors: 0, warnings: 0 } : null);
    summaries.push(summary);
    results.push({
      name: command.name,
      status,
      ...(includeOutput ? {
        stdout: result.stdout ?? "",
        stderr: result.stderr ?? "",
        summary,
      } : {}),
    });
  }

  const combinedSummary = summaries.every(Boolean)
    ? summaries.reduce(
        (total, summary) => ({
          problems: total.problems + summary.problems,
          errors: total.errors + summary.errors,
          warnings: total.warnings + summary.warnings,
        }),
        { problems: 0, errors: 0, warnings: 0 },
      )
    : null;
  if (combinedSummary) {
    write("\n=== combined lint summary ===");
    write(formatCombinedSummary(combinedSummary, color));
  }

  return {
    ok: results.every((result) => result.status === 0),
    results,
    combinedSummary,
  };
}

const isDirectExecution =
  process.argv[1] &&
  import.meta.url ===
    pathToFileURL(realpathSync(path.resolve(process.argv[1]))).href;

if (isDirectExecution) {
  void (async () => {
    try {
      const workspace = await loadWorkspaceCustomization(process.cwd());
      const config = loadConfig(process.cwd());
      const layoutIssues = validateRepositoryLayout(config, { command: "lint" });
      if (layoutIssues.length > 0) {
        for (const issue of layoutIssues) {
          console.error(`Configuration error ${issue.field}: ${issue.message}`);
        }
        process.exitCode = 1;
        return;
      }
      const result = runLint({
        root: config.root,
        maxOldSpaceSizeMb: config.tools.eslint.maxOldSpaceSizeMb,
        extensionChecks: workspace.extension.checks,
        ruleControls: config.rules,
      });
      if (!result.ok) process.exitCode = 1;
    } catch (error) {
      console.error(
        `Lint runner failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      process.exitCode = 1;
    }
  })();
}
