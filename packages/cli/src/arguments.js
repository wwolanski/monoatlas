import path from "node:path";
import { commandCatalog, commandUsage } from "#cli/command-catalog.js";
import { readChangedRepositoryPaths } from "#cli/git-changed-paths.js";

const ownedFlags = new Set(Object.values(commandCatalog).flatMap(({ options }) => Object.keys(options)));
const analysisCommands = new Set(["check", "lint", "repo", "typecheck", "dead-code"]);
const analysisValueFlags = new Set([
  "--owner", "--affected", "--since", "--workers", "--memory-budget", "--worker-memory", "--timeout", "--analysis-cache",
]);
const positiveIntegerFlags = new Set(["--workers", "--memory-budget", "--worker-memory", "--timeout"]);

function argumentError(command, message) {
  const ruleHint = command === "rules" ? " Use repoatlas inspect-rule <ID> for full rule metadata." : "";
  return new Error(`${message}. Usage: ${commandUsage(command)}. Run \`repoatlas ${command} --help\` for arguments and options.${ruleHint}`);
}

function knownCommand(command, helpContext) {
  if (!Object.hasOwn(commandCatalog, command)) {
    if (helpContext) throw argumentError("help", `Unknown RepoAtlas command: ${command}`);
    throw new Error(`Unknown RepoAtlas command: ${command}. Run \`repoatlas --help\` to list commands.`);
  }
  return command;
}

export function parseArguments(argv, { root = process.cwd() } = {}) {
  const args = argv.length ? [...argv] : ["--help"];
  const explicitCommand = args[0] && !args[0].startsWith("-");
  const command = explicitCommand ? knownCommand(args.shift()) : "check";
  if (command === "help") {
    if (args.includes("--help") || args.includes("-h")) {
      return { command: "help", helpCommand: "help", forwarded: [] };
    }
    if (args.length > 1) throw argumentError("help", "Expected at most one command name");
    return { command: "help", helpCommand: args.length ? knownCommand(args[0], true) : undefined, forwarded: [] };
  }
  const separator = args.indexOf("--");
  const helpArgs = separator === -1 ? args : args.slice(0, separator);
  if (helpArgs.includes("--help") || helpArgs.includes("-h")) {
    return { command: "help", helpCommand: explicitCommand ? command : undefined, forwarded: [] };
  }
  const definition = commandCatalog[command];
  let format;
  let detailed = false;
  const forwarded = [];
  const owners = [];
  const affectedPaths = [];
  const baseRevisions = [];
  const execution = {};
  let cacheDirectory;
  let gitBase;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--" && definition.passthrough) {
      forwarded.push(...args.slice(index));
      break;
    }
    if (!argument.startsWith("-")) {
      if (!definition.passthrough && definition.arguments.length === 0) {
        throw argumentError(command, `Unexpected repoatlas ${command} argument: ${argument}`);
      }
      forwarded.push(argument);
      continue;
    }
    const [flag, inline] = argument.split(/=(.*)/s);
    const option = Object.hasOwn(definition.options, flag) ? definition.options[flag] : undefined;
    if (!option) {
      if (!definition.passthrough || ownedFlags.has(flag)) {
        throw argumentError(command, `Unknown repoatlas ${command} option: ${argument}`);
      }
      forwarded.push(argument);
      continue;
    }
    if (!option.value) {
      if (inline !== undefined) throw argumentError(command, `${flag} does not take a value`);
      if (flag === "--detailed") detailed = true;
      else forwarded.push(argument);
      continue;
    }
    const value = inline ?? args[++index];
    if (!value || (value.startsWith("-") && !(flag === "--design" && value === "-"))) throw argumentError(command, `${flag} requires ${option.value}`);
    if (flag === "--format") format = value;
    else if (analysisCommands.has(command) && analysisValueFlags.has(flag)) {
      if (positiveIntegerFlags.has(flag)) {
        if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
          throw argumentError(command, `${flag} must be a positive integer`);
        }
        const property = {
          "--workers": "concurrency",
          "--memory-budget": "memoryBudgetMb",
          "--worker-memory": "workerMemoryMb",
          "--timeout": "timeoutMs",
        }[flag];
        if (Object.hasOwn(execution, property)) throw argumentError(command, `${flag} may only be specified once`);
        execution[property] = Number(value);
      } else if (flag === "--owner") owners.push(value);
      else if (flag === "--affected") affectedPaths.push(value);
      else if (flag === "--since") baseRevisions.push(value);
      else if (flag === "--analysis-cache") {
        if (cacheDirectory !== undefined) throw argumentError(command, `${flag} may only be specified once`);
        cacheDirectory = path.resolve(process.cwd(), value);
      }
    } else if (inline === undefined) forwarded.push(argument, value);
    else forwarded.push(argument);
  }
  if (format !== undefined && !["text", "json"].includes(format)) {
    throw argumentError(command, '--format must be either "text" or "json"');
  }
  if (baseRevisions.length > 1) throw argumentError(command, "--since may only be specified once");
  if (baseRevisions.length && (owners.length || affectedPaths.length)) {
    throw argumentError(command, "--since is mutually exclusive with --owner and --affected");
  }
  if (owners.length && affectedPaths.length) {
    throw argumentError(command, "--owner and --affected are mutually exclusive");
  }
  let scope = owners.length ? { mode: "selected", owners } : affectedPaths.length ? { mode: "affected", paths: affectedPaths } : undefined;
  if (baseRevisions.length) {
    try {
      const diff = readChangedRepositoryPaths({ root, revision: baseRevisions[0] });
      scope = { mode: "affected", paths: diff.paths };
      gitBase = diff.baseRevision;
    } catch (error) {
      throw argumentError(command, error.message);
    }
  }
  return {
    command,
    format,
    detailed,
    forwarded,
    scope,
    execution: Object.keys(execution).length ? execution : undefined,
    cacheDirectory,
    ...(gitBase ? { gitBase } : {}),
  };
}
