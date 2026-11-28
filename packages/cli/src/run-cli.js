import { parseArguments } from "#cli/arguments.js";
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
    await printHelp(write, helpCommand);
    return { ok: true, command, diagnostics: [], errors: [] };
  }

  const { resolveRepositoryRoot } = await import("@repoatlas/analyzer/workspace");
  const repositoryRoot = resolveRepositoryRoot(root);

  if (command === "context") {
    const { runContextCommand } = await import("#cli/commands/context.js");
    return runContextCommand({ root, forwarded, format: requestedFormat, write });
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
    return runPlanCommand({ command, root, forwarded, format: requestedFormat, write });
  }

  if (["apply", "recover-plan"].includes(command)) {
    const { runApplyCommand } = await import("#cli/commands/apply.js");
    return runApplyCommand({ command, root, repositoryRoot, forwarded, format: requestedFormat ?? "json", write });
  }

  if (["inspect", "options"].includes(command)) {
    const { runInspectCommand } = await import("#cli/commands/inspect.js");
    return runInspectCommand({ command, root, repositoryRoot, forwarded, format: requestedFormat, write });
  }

  if (["seed", "reference", "decisions"].includes(command)) {
    const { runArchitectureCommand } = await import("#cli/commands/architecture.js");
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
    const { runTestingCommand } = await import("#cli/commands/testing.js");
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

  if (["init", "sync"].includes(command)) {
    const { runWorkspaceCommand } = await import("#cli/commands/workspace.js");
    return runWorkspaceCommand({ command, repositoryRoot, forwarded, format: requestedFormat, write });
  }

  if (["rules", "inspect-rule"].includes(command)) {
    const { runRulesCommand } = await import("#cli/commands/rules.js");
    return runRulesCommand({ command, repositoryRoot, forwarded, format: requestedFormat, write });
  }

  const { runAnalysisCommand } = await import("#cli/commands/analysis.js");
  return runAnalysisCommand({ command, repositoryRoot, requestedFormat, detailed, forwarded, scope, gitBase,
    execution, cacheDirectory, write, writeOutput, signal });
}
