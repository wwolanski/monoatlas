import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { diagnosticsSummary } from "#src/domain/diagnostics/diagnostic.js";
import { lintMessageRegistry } from "#src/domain/rules/registry/index.js";
import { lintDiagnostics } from "#src/analysis/lint-diagnostics.js";
import {
  validateExtensionChecks,
} from "#src/checks/extension-check.js";
import { isRuleEnabled } from "#src/infrastructure/repository/rule-controls.js";
import { resolveRepositoryRoot } from "#src/workspace/repository-root.js";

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

function resolveEslintConfig() {
  return fileURLToPath(new URL("../infrastructure/eslint/config.js", import.meta.url));
}

export function runLint({
  root = process.cwd(),
  eslintArgs = [],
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
  registry = lintMessageRegistry,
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
  const ownedOptions = ["--config", "-c", "--format", "-f", "--output-file", "-o", "--max-warnings", "--quiet"];
  if (forwardedEslintArgs.some((argument) => ownedOptions.some((flag) => argument === flag || argument.startsWith(`${flag}=`) || (flag.length === 2 && argument.startsWith(flag))))) {
    throw new Error("RepoAtlas owns the ESLint configuration, diagnostic format and failure policy; configure rules through .repoatlas.");
  }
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
        "--format",
        "json",
        ...forwardedEslintArgs,
      ],
    },
    {
      name: "type-locality",
      kind: "check",
      args: [checker, "--format=json"],
    },
    ...validatedExtensionChecks
      .filter((check) => isRuleEnabled(ruleControls, check.ruleId))
      .map((check) => ({
        name: check.name,
        kind: "check",
        args: [extensionChecker, check.name, "--format=json"],
      })),
  ].filter(
    (command) =>
      (!checksOnly || command.kind === "check") &&
      (!eslintOnly || command.kind === "eslint"),
  );
  const results = [];
  const diagnostics = [];
  const errors = [];
  for (const command of commands) {
    write(`\n=== ${command.name} ===`);
    const result = execute(process.execPath, command.args, {
      cwd: repositoryRoot,
      encoding: "utf8",
      env: environment,
      maxBuffer: 16 * 1024 * 1024,
      stdio: ["inherit", "pipe", "pipe"],
    });
    writeOutput(result.stderr ?? "", "stderr");
    let found = [];
    let failure;
    try {
      if (result.error) throw result.error;
      if (result.signal || result.status === null || result.status > 1) {
        throw new Error(result.stderr?.trim() || `${command.name} terminated (${result.signal ?? result.status})`);
      }
      const payload = JSON.parse(result.stdout);
      if (command.kind !== "eslint") for (const notice of payload.notices ?? []) write(notice);
      if (command.kind !== "eslint" && payload.errors?.length) {
        throw new Error(payload.errors.map((error) => error.message).join("\n"));
      }
      found = lintDiagnostics(payload, { kind: command.kind === "eslint" ? "eslint" : command.name, root: repositoryRoot, registry, ruleControls });
      if (result.status !== 0 && !found.some((diagnostic) => diagnostic.severity === "error")) {
        throw new Error(result.stderr?.trim() || `${command.name} failed without error diagnostics (exit ${result.status})`);
      }
    } catch (error) {
      failure = { stage: command.name, message: error instanceof Error ? error.message : String(error) };
      errors.push(failure);
    }
    diagnostics.push(...found);
    const summary = diagnosticsSummary(found);
    results.push({
      name: command.name,
      status: failure || summary.errors ? 1 : 0,
      ...(includeOutput ? { stdout: result.stdout ?? "", stderr: result.stderr ?? "", summary } : {}),
    });
  }
  return {
    ok: errors.length === 0 && diagnostics.every((diagnostic) => diagnostic.severity !== "error"),
    results,
    diagnostics,
    errors,
    combinedSummary: diagnosticsSummary(diagnostics),
  };
}
