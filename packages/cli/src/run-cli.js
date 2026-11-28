import fs from "node:fs";
import path from "node:path";
import { analyzeRepository } from "@repoatlas/analyzer";
import { readRepositoryConfig } from "@repoatlas/analyzer/config";
import { resolveRepositoryRoot } from "@repoatlas/analyzer/workspace";
import { runArchitectureCommand } from "#cli/commands/architecture.js";
import { runApplyCommand } from "#cli/commands/apply.js";
import { runInspectCommand } from "#cli/commands/inspect.js";
import { runContextCommand } from "#cli/commands/context.js";
import { runReviewCommand } from "#cli/commands/review.js";
import { runPlanCommand } from "#cli/commands/plan.js";
import { runConfigCommand } from "#cli/commands/config.js";
import { runRulesCommand } from "#cli/commands/rules.js";
import { runWorkspaceCommand } from "#cli/commands/workspace.js";
import { runTestingCommand } from "#cli/commands/testing.js";
import { parseArguments } from "#cli/arguments.js";
import { configurationFailure, outputDiagnostics } from "#cli/presentation/diagnostics.js";
import { outputAnalysisExecution, outputExecutionSummary } from "#cli/presentation/execution.js";
import { printHelp } from "#cli/presentation/help.js";

export async function runRepoAtlas({
  root = process.cwd(),
  argv = [],
  write = (message) => console.log(message),
  writeOutput,
  signal,
} = {}) {
  const {
    command,
    helpCommand,
    format: requestedFormat,
    detailed,
    forwarded,
    scope,
    gitBase,
    execution,
    cacheDirectory,
  } = parseArguments(argv, { root });

  if (command === "help") {
    printHelp(write, helpCommand);
    return { ok: true, command, diagnostics: [], errors: [] };
  }

  const repositoryRoot = resolveRepositoryRoot(root);

  if (command === "context") return runContextCommand({ root, forwarded, format: requestedFormat, write });
  if (command === "review") return runReviewCommand({ root, forwarded, format: requestedFormat, write });

  if (command === "config") {
    return runConfigCommand({ command, root, repositoryRoot, forwarded, format: requestedFormat ?? "json", write });
  }

  if (["plan", "validate-plan"].includes(command)) {
    return runPlanCommand({ command, root, forwarded, format: requestedFormat, write });
  }

  if (["apply", "recover-plan"].includes(command)) {
    return runApplyCommand({ command, root, repositoryRoot, forwarded, format: requestedFormat ?? "json", write });
  }

  if (["inspect", "options"].includes(command)) {
    return runInspectCommand({ command, root, repositoryRoot, forwarded, format: requestedFormat, write });
  }

  if (["seed", "reference", "decisions"].includes(command)) {
    return runArchitectureCommand({
      command,
      root,
      repositoryRoot,
      forwarded,
      format: requestedFormat,
      write,
    });
  }

  if (command === "tests") {
    const controller = signal ? null : new AbortController();
    const cancel = () => controller?.abort();
    if (controller) {
      process.on("SIGINT", cancel);
      process.on("SIGTERM", cancel);
    }
    try {
      return await runTestingCommand({ root, repositoryRoot, forwarded, format: requestedFormat ?? "json", write,
        signal: signal ?? controller.signal });
    } finally {
      if (controller) {
        process.removeListener("SIGINT", cancel);
        process.removeListener("SIGTERM", cancel);
      }
    }
  }

  const workspaceResult = runWorkspaceCommand({
    command,
    repositoryRoot,
    forwarded,
    format: requestedFormat,
    write,
  });
  if (workspaceResult) return workspaceResult;

  const rulesResult = await runRulesCommand({
    command,
    repositoryRoot,
    forwarded,
    format: requestedFormat,
    write,
  });
  if (rulesResult) return rulesResult;

  const configPath = path.join(repositoryRoot, ".repoatlas/config.yaml");
  let preparationIssue;
  try {
    if (!fs.statSync(configPath).isFile()) {
      preparationIssue = {
        field: ".repoatlas/config.yaml",
        message: `Configuration path "${configPath}" must be a regular file.`,
      };
    }
  } catch (error) {
    preparationIssue = {
      field: ".repoatlas/config.yaml",
      message: error.code === "ENOENT"
        ? `Configuration file "${configPath}" is missing.`
        : `Configuration file "${configPath}" could not be accessed: ${error.message}`,
      ...(error.code === "ENOENT" ? {
        hint: `Run \`repoatlas init\` from \`${repositoryRoot}\` to prepare the repository, then rerun \`repoatlas ${command}\`.`,
      } : {}),
    };
  }
  if (preparationIssue) {
    return configurationFailure({
      command,
      root: repositoryRoot,
      format: requestedFormat,
      issues: [preparationIssue],
      write,
    });
  }

  if (gitBase && scope.paths.length === 0) {
    const skipped = { apiVersion: "repoatlas.analysis-skip/v1", command, status: "not-run", reason: "no-changed-paths",
      baseRevision: gitBase, paths: [], ok: true, diagnostics: [], errors: [] };
    const format = requestedFormat ?? readRepositoryConfig(repositoryRoot).parsed?.tooling?.tools?.output?.format;
    write(format === "json" ? JSON.stringify(skipped) : `No changed paths since ${gitBase}. Analysis skipped.`);
    return skipped;
  }

  if (command === "check" && requestedFormat !== "json") {
    let progressFormat = requestedFormat;
    if (!progressFormat) {
      try {
        progressFormat = readRepositoryConfig(repositoryRoot).parsed?.tooling?.tools?.output?.format;
      } catch {
        // Analysis reports configuration read and parse errors below.
      }
    }
    if (progressFormat !== "json") {
      write("Running check. This may take up to few minutes. Please wait..");
    }
  }

  // Keep writes from the analyzer in their original order across both streams.
  const events = [];
  const abortController = execution && !signal ? new AbortController() : null;
  const abortOnSignal = (name) => {
    const reason = new Error(`Received ${name}`);
    reason.name = "AbortError";
    abortController?.abort(reason);
  };
  const onSigint = () => abortOnSignal("SIGINT");
  const onSigterm = () => abortOnSignal("SIGTERM");
  if (abortController) {
    process.on("SIGINT", onSigint);
    process.on("SIGTERM", onSigterm);
  }
  let result;
  try {
    result = await analyzeRepository({
      root: repositoryRoot,
      command,
      eslintArgs: forwarded,
      ...(scope ? { scope: gitBase ? { ...scope, baseRevision: gitBase } : scope } : {}),
      ...(execution ? { execution } : {}),
      ...(cacheDirectory ? { cacheDirectory } : {}),
      ...(signal || abortController ? { signal: signal ?? abortController.signal } : {}),
      write: (message) => events.push({ type: "line", message }),
      writeOutput: (message, stream) => events.push({ type: "output", message, stream }),
    });
  } finally {
    if (abortController) {
      process.removeListener("SIGINT", onSigint);
      process.removeListener("SIGTERM", onSigterm);
    }
  }
  const format = requestedFormat ?? result.format;
  if (format === "json") write(JSON.stringify(result));
  else {
    const showDetails = command !== "check" || detailed;
    const outputWriter = writeOutput ?? ((message) => process.stdout.write(message));
    if (command === "check" && detailed) outputAnalysisExecution({ records: result.execution.records, workspace: result.workspace, write });
    for (const event of showDetails ? events : []) {
      if (event.type === "line") {
        // Legacy stage headings are partial; the execution ledger above covers every provider.
        if (command !== "check" || !/^\s*=== [^\n]+ ===\s*$/.test(event.message)) write(event.message);
      }
      else outputWriter(event.message, event.stream);
    }
    write(`RepoAtlas workspace analysis — ${result.status}`);
    if (showDetails) write(`Repository root: ${result.root}`);
    outputDiagnostics({ diagnostics: result.diagnostics, summary: result.summary, format, write });
    for (const error of result.errors) write(`ERROR ${error.stage}${error.field ? ` ${error.field}` : ""}\n${error.message}${error.hint ? `\nHint: ${error.hint}` : ""}`);
    if (!showDetails && !scope) return result;
    if (showDetails) {
      outputExecutionSummary({ records: result.execution.records, write });
      for (const limitation of result.limitations) write(typeof limitation === "string" ? limitation : limitation.message);
    }
    const analysisScope = result.scope;
    if (!analysisScope || analysisScope.mode === "full" && analysisScope.requested == null) {
      write("Analysis scope: full (scope omitted)");
    } else {
      const selected = analysisScope.selectedWorkspaceIds ?? analysisScope.selected ?? [];
      write(`Analysis scope: ${analysisScope.mode ?? "unknown"}${selected.length ? `; selected owners: ${selected.join(", ")}` : ""}`);
    }
    for (const reason of analysisScope?.fallbackReasons ?? []) {
      write(`Scope fallback: ${typeof reason === "string" ? reason : reason.message ?? JSON.stringify(reason)}`);
    }
    const fallbackFacts = analysisScope?.fallbackFacts ?? [];
    for (const fact of fallbackFacts.slice(0, 8)) {
      write(`  ${[fact.path, fact.specifier, fact.reason].filter(Boolean).join(" — ")}`);
    }
    if (fallbackFacts.length > 8) write(`  … ${fallbackFacts.length - 8} more fallback facts in --format json`);
    if (!showDetails) return result;
    const unknownExecutionRecords = result.execution.records.filter((record) => record.status === "unknown").length;
    write(`Unknown facts: ${result.unknown.length}; unknown execution records: ${unknownExecutionRecords}. Coverage applies to selected executors and owners.`);
  }
  return result;
}
