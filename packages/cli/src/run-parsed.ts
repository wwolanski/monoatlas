import type { parseArguments } from "#cli/arguments.js";
import type { CliOptions, CliResult } from "#cli/cli-contract.types.js";
import { cliVersion } from "#cli/cli-version.js";
import { printHelp } from "#cli/presentation/help.js";
import type { RunObservation } from "#cli/run-observation.types.js";

type Parsed = ReturnType<typeof parseArguments>;
type RunOptions = Omit<CliOptions, "argv" | "root"> & { root: string; observation?: RunObservation };

type CommandInput = Extract<Parsed, { output: object }> & RunOptions & {
  reportPath?: string;
  write: ((message: string) => void) & { json(value: unknown): void };
};

export async function runParsed(parsed: Parsed, {
  root, write = (message) => console.log(message), writeOutput, signal, observation,
}: RunOptions): Promise<CliResult> {
  if (parsed.command === "version") {
    write(`MonoAtlas CLI ${cliVersion()}`);
    return { ok: true, command: "version", diagnostics: [], errors: [] };
  }
  if (!("output" in parsed)) {
    await printHelp(write, parsed.helpCommand);
    return { ok: true, command: "help", diagnostics: [], errors: [] };
  }

  const { createCommandOutput } = await import("#cli/presentation/command-output.js");
  const output = createCommandOutput({ root, command: parsed.command, output: parsed.output, write, writeOutput });
  const result = await executeCommand({ ...parsed, root, signal, observation, reportPath: output.target,
    write: output.write, writeOutput: output.writeOutput });
  output.finish(result);
  return result;
}

function isCliResult(value: unknown): value is CliResult {
  return typeof value === "object" && value !== null && "command" in value && typeof value.command === "string"
    && "ok" in value && typeof value.ok === "boolean" && "errors" in value && Array.isArray(value.errors)
    && (!("diagnostics" in value) || Array.isArray(value.diagnostics))
    && (!("exitCode" in value) || typeof value.exitCode === "number");
}

async function executeCommand({ command, format: requestedFormat, detailed, output, forwarded, scope, gitBase,
  execution, cacheDirectory, watchCheck, root, signal, reportPath, write, writeOutput, observation }: CommandInput): Promise<CliResult> {
  if (command === "report") {
    const { runReportCommand } = await import("#cli/commands/report.js");
    return runReportCommand({ root, forwarded, full: output.full, write });
  }
  const { resolveRepositoryRoot } = await import("@monoatlas/analyzer/config");
  const repositoryRoot = resolveRepositoryRoot(root);
  if (command === "watch") {
    const { runWatchCommand } = await import("#cli/commands/watch.js");
    const result: unknown = await runWatchCommand({ root, repositoryRoot, watchCheck, signal, write, supervisor: observation?.supervisor });
    if (!isCliResult(result)) throw new Error("Invalid watch command result.");
    return result;
  }
  if (command === "context") {
    const { runContextCommand } = await import("#cli/commands/context.js");
    return runContextCommand({ root, forwarded, format: requestedFormat, full: output.full, write });
  }
  if (command === "review") {
    const { runReviewCommand } = await import("#cli/commands/review.js");
    return runReviewCommand({ root, forwarded, format: requestedFormat, write });
  }

  if (command === "directories") {
    const { runDirectoriesCommand } = await import("#cli/commands/directories.js");
    return runDirectoriesCommand({ root, repositoryRoot, forwarded, format: requestedFormat, write });
  }
  if (command === "config" && forwarded[0] === "resolve") {
    const { runConfigResolveCommand } = await import("#cli/commands/config-resolve.js");
    return runConfigResolveCommand({ root, repositoryRoot, forwarded, format: requestedFormat ?? "text", write });
  }
  if (command === "config" && (forwarded[0] === "layout" || forwarded[0] === "migrate")) {
    const { runConfigLayoutCommand } = await import("#cli/commands/config-layout.js");
    return runConfigLayoutCommand({ root, forwarded, format: requestedFormat ?? "json", write });
  }
  if (command === "config") {
    if (forwarded.length && (forwarded.length !== 1 || forwarded[0] !== "--proposal")) {
      throw new Error("Use matlas config --proposal, config layout, config resolve or config migrate [--to 4] [--apply].");
    }
    const { runConfigCommand } = await import("#cli/commands/config.js");
    return runConfigCommand({ command, root, repositoryRoot, forwarded, format: requestedFormat ?? "json", write });
  }

  if (["plan", "validate-plan"].includes(command)) {
    const { runPlanCommand } = await import("#cli/commands/plan.js");
    return runPlanCommand({ command, root, forwarded, format: requestedFormat, reportPath, write });
  }

  if (["apply", "recover-plan"].includes(command)) {
    const { runApplyCommand } = await import("#cli/commands/apply.js");
    return runApplyCommand({ command, root, repositoryRoot, reportPath, forwarded, format: requestedFormat ?? "json", write });
  }

  if (["inspect", "options"].includes(command)) {
    const { runInspectCommand } = await import("#cli/commands/inspect.js");
    return runInspectCommand({ command, root, repositoryRoot, forwarded, format: requestedFormat, full: output.full, write });
  }

  if (command === "routes") {
    const { runRoutesCommand } = await import("#cli/commands/routes.js");
    return runRoutesCommand({ root: repositoryRoot, forwarded, format: requestedFormat ?? "json", write });
  }

  if (["seed", "reference", "decisions"].includes(command)) {
    const { runArchitectureCommand } = await import("#cli/commands/architecture.js");
    return runArchitectureCommand({
      command,
      root,
      repositoryRoot,
      forwarded,
      format: requestedFormat,
      reportPath,
      write,
    });
  }

  if (command === "tests") {
    if (forwarded[0] === "migrate") {
      const { runTestingMigrationCommand } = await import("#cli/commands/testing-migrate.js");
      return runTestingMigrationCommand({ root, repositoryRoot, forwarded: forwarded.slice(1), format: requestedFormat ?? "json", write, reportPath });
    }
    const { runTestingCommand } = await import("#cli/commands/testing.js");
    const controller = signal ? null : new AbortController();
    const cancel = () => controller?.abort();
    if (controller) {
      process.on("SIGINT", cancel);
      process.on("SIGTERM", cancel);
    }
    try {
      const result: unknown = await runTestingCommand({ api: undefined, repositoryRoot, forwarded, format: requestedFormat ?? "json", full: output.full, write,
        signal: signal ?? controller?.signal });
      if (!isCliResult(result)) throw new Error("Invalid testing command result.");
      return result;
    } finally {
      if (controller) {
        process.removeListener("SIGINT", cancel);
        process.removeListener("SIGTERM", cancel);
      }
    }
  }

  if (["init", "sync"].includes(command)) {
    const { runWorkspaceCommand } = await import("#cli/commands/workspace.js");
    const result = runWorkspaceCommand({ command, repositoryRoot, forwarded, format: requestedFormat, reportPath, write });
    if (!result) throw new Error(`Unhandled command: ${command}`);
    return result;
  }

  if (["rules", "inspect-rule"].includes(command)) {
    const { runRulesCommand } = await import("#cli/commands/rules.js");
    const result = await runRulesCommand({ command, repositoryRoot, forwarded, format: requestedFormat, write });
    if (!result) throw new Error(`Unhandled command: ${command}`);
    return result;
  }

  const { runAnalysisCommand } = await import("#cli/commands/analysis.js");
  return runAnalysisCommand({ command, repositoryRoot, requestedFormat, detailed, full: output.full, forwarded, scope, gitBase,
    execution, cacheDirectory, write, writeOutput, signal, observation });
}
