import fs from "node:fs";
import path from "node:path";
import { analyzeRepository } from "@repoatlas/analyzer";
import { resolveRepositoryRoot } from "@repoatlas/analyzer/workspace";
import { runArchitectureCommand } from "#cli/commands/architecture.js";
import { runApplyCommand } from "#cli/commands/apply.js";
import { runInspectCommand } from "#cli/commands/inspect.js";
import { runPlanCommand } from "#cli/commands/plan.js";
import { runConfigCommand } from "#cli/commands/config.js";
import { runRulesCommand } from "#cli/commands/rules.js";
import { runWorkspaceCommand } from "#cli/commands/workspace.js";
import { parseArguments } from "#cli/arguments.js";
import { configurationFailure, outputConfigurationScope, outputDiagnostics } from "#cli/presentation/diagnostics.js";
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
    forwarded,
    scope,
    execution,
    cacheDirectory,
  } = parseArguments(argv);

  if (command === "help") {
    printHelp(write, helpCommand);
    return { ok: true, command, diagnostics: [], errors: [] };
  }

  const repositoryRoot = resolveRepositoryRoot(root);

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
      ...(scope ? { scope } : {}),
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
  if (result.apiVersion === "repoatlas.analysis/v2") {
    if (format === "json") write(JSON.stringify(result));
    else {
      write(`RepoAtlas workspace analysis — ${result.status}`);
      outputDiagnostics({ diagnostics: result.diagnostics, summary: result.summary, format, write });
      for (const error of result.errors) write(`ERROR ${error.stage}${error.field ? ` ${error.field}` : ""}\n${error.message}`);
      for (const record of result.execution.records) write(`${JSON.stringify(record.owner)} ${record.executor.provider}/${record.executor.rule}: ${record.status} (${record.scope.coverage})`);
      for (const limitation of result.limitations) write(typeof limitation === "string" ? limitation : limitation.message);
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
      const unknownExecutionRecords = result.execution.records.filter((record) => record.status === "unknown").length;
      write(`Unknown facts: ${result.unknown.length}; unknown execution records: ${unknownExecutionRecords}. Coverage applies to selected executors and owners.`);
    }
    return result;
  }
  if (result.errors.some((error) => error.stage === "configuration")) {
    return configurationFailure({
      command,
      root: repositoryRoot,
      format,
      issues: result.errors,
      write,
    });
  }
  if (format === "json") {
    write(
      JSON.stringify({
        apiVersion: "repoatlas.analysis/v1",
        command,
        root: result.root,
        diagnostics: result.diagnostics,
        errors: result.errors,
        lint: result.lintResults,
        summary: result.summary,
        providerSummary: result.providerSummary,
        execution: result.execution,
        coverage: result.coverage,
        configuration: result.configuration,
        scaffoldFiles: result.scaffoldFiles ?? [],
      }),
    );
  } else {
    const outputWriter = writeOutput ?? ((message) => process.stdout.write(message));
    for (const event of events) {
      if (event.type === "line") write(event.message);
      else outputWriter(event.message, event.stream);
    }
    outputConfigurationScope(result.configuration, write);
    outputDiagnostics({
      diagnostics: result.diagnostics,
      summary: result.summary,
      format,
      write,
    });
    for (const error of result.errors) {
      write(`\nERROR ${error.stage}\n${error.message}`);
    }
  }
  return result;
}
