import { parseArguments } from "#cli/arguments.js";
import { printHelp } from "#cli/presentation/help.js";

export async function runMonoAtlas({
  root = process.cwd(),
  argv = [],
  write = (message) => console.log(message),
  writeOutput,
  signal,
} = {}) {
  const parsed = parseArguments(argv, { root });
  if (parsed.command === "help") {
    await printHelp(write, parsed.helpCommand);
    return { ok: true, command: "help", diagnostics: [], errors: [] };
  }

  const { createCommandOutput } = await import("#cli/presentation/command-output.js");
  const output = createCommandOutput({ root, command: parsed.command, output: parsed.output, write, writeOutput });
  const result = await executeCommand({ ...parsed, root, signal, reportPath: output.target,
    write: output.write, writeOutput: output.writeOutput });
  output.finish(result);
  return result;
}

async function executeCommand({ command, format: requestedFormat, detailed, output, forwarded, scope, gitBase,
  execution, cacheDirectory, watchCheck, root, signal, reportPath, write, writeOutput }) {
  if (command === "report") {
    const { runReportCommand } = await import("#cli/commands/report.js");
    return runReportCommand({ root, forwarded, full: output.full, write });
  }
  const { resolveRepositoryRoot } = await import("@monoatlas/analyzer/workspace");
  const repositoryRoot = resolveRepositoryRoot(root);
  if (command === "watch") {
    const { runWatchCommand } = await import("#cli/commands/watch.js");
    return runWatchCommand({ root, repositoryRoot, watchCheck, signal, write });
  }
  if (command === "context") {
    const { runContextCommand } = await import("#cli/commands/context.js");
    return runContextCommand({ root, forwarded, format: requestedFormat, full: output.full, write });
  }
  if (command === "review") {
    const { runReviewCommand } = await import("#cli/commands/review.js");
    return runReviewCommand({ root, forwarded, format: requestedFormat, write });
  }

  if (command === "config") {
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
    const { runTestingCommand } = await import("#cli/commands/testing.js");
    const controller = signal ? null : new AbortController();
    const cancel = () => controller?.abort();
    if (controller) {
      process.on("SIGINT", cancel);
      process.on("SIGTERM", cancel);
    }
    try {
      return await runTestingCommand({ root, repositoryRoot, forwarded, format: requestedFormat ?? "json", full: output.full, write,
        signal: signal ?? controller.signal });
    } finally {
      if (controller) {
        process.removeListener("SIGINT", cancel);
        process.removeListener("SIGTERM", cancel);
      }
    }
  }

  if (["init", "sync"].includes(command)) {
    const { runWorkspaceCommand } = await import("#cli/commands/workspace.js");
    return runWorkspaceCommand({ command, repositoryRoot, forwarded, format: requestedFormat, reportPath, write });
  }

  if (["rules", "inspect-rule"].includes(command)) {
    const { runRulesCommand } = await import("#cli/commands/rules.js");
    return runRulesCommand({ command, repositoryRoot, forwarded, format: requestedFormat, write });
  }

  const { runAnalysisCommand } = await import("#cli/commands/analysis.js");
  return runAnalysisCommand({ command, repositoryRoot, requestedFormat, detailed, full: output.full, forwarded, scope, gitBase,
    execution, cacheDirectory, write, writeOutput, signal });
}
