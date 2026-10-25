import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { analysisStages } from "#src/application/analysis/stages.js";

import { diagnosticsSummary } from "#src/domain/diagnostics/diagnostic.js";
import { lintMessageRegistry, validateRuleConfiguration } from "#src/domain/rules/registry/index.js";
import { lintDiagnostics } from "#src/infrastructure/eslint/lint-diagnostics.js";
import {
  createExecutionRecord,
  repositoryScope,
} from "#src/application/analysis/execution-evidence.js";
import {
  validateExtensionChecks,
} from "#src/infrastructure/extensions/extension-check.js";
import { isRuleEnabled } from "#src/infrastructure/repository/rule-controls.js";
import { resolveRepositoryRoot } from "#src/infrastructure/repository/repository-root.js";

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
  return fileURLToPath(new URL("./config.js", import.meta.url));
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
  executors = analysisStages.find((stage) => stage.id === "lint").executors,
} = {}) {
  validateRuleConfiguration(registry, ruleControls);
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
    new URL("../repository/check-type-locality.mjs", import.meta.url),
  );
  const extensionChecker = fileURLToPath(
    new URL("../extensions/run-extension-check.mjs", import.meta.url),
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
  const execution = [];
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
      const reportedError = command.kind === "eslint"
        ? payload.some((file) => file.messages.some((message) => message.severity === 2))
        : found.some((diagnostic) => diagnostic.severity === "error");
      if (result.status !== 0 && !reportedError) {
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
    const linkedExecutors = [
      ...executors,
      ...Object.values(registry)
        .flatMap((definitions) => Object.values(definitions))
        .flatMap((definition) => definition.executors ?? []),
    ].filter((candidate) => candidate.rule === command.name);
    const uniqueExecutors = new Map(linkedExecutors.map((candidate) => [
      JSON.stringify({
        provider: candidate.provider,
        integration: candidate.integration,
        rule: candidate.rule,
      }),
      { provider: candidate.provider, integration: candidate.integration, rule: candidate.rule },
    ]));
    for (const executor of uniqueExecutors.values()) {
      execution.push(createExecutionRecord({
        executor,
        status: failure ? "failed" : "completed",
        scope: repositoryScope(`${command.name} command outcome only; per-rule and per-path coverage is unknown.`),
        ...(failure ? { error: failure.message } : {}),
      }));
    }
  }
  return {
    ok: errors.length === 0 && diagnostics.every((diagnostic) => diagnostic.severity !== "error"),
    results,
    diagnostics,
    errors,
    combinedSummary: diagnosticsSummary(diagnostics),
    execution,
  };
}
