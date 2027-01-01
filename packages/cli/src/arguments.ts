import path from "node:path";

import { commandCatalog, commandUsage, presentationOptions } from "#cli/command-catalog.js";
import { readChangedRepositoryPaths } from "#cli/git-changed-paths.js";
import { resolveHelpRoute } from "#cli/help-routing.js";
import { validateOutputOptions } from "#cli/output-options.js";
import type { OutputOptions, RawOutput } from "#cli/output-options.types.js";

const ownedFlags = new Set(Object.values(commandCatalog).flatMap(({ options }) => Object.keys(options)));
const analysisCommands = new Set(["check", "lint", "repo", "typecheck", "dead-code"]);
const analysisValueFlags = new Set([
  "--owner", "--affected", "--since", "--workers", "--memory-budget", "--worker-memory", "--timeout", "--analysis-cache",
]);
const positiveIntegerFlags = new Set(["--workers", "--memory-budget", "--worker-memory", "--timeout"]);

function argumentError(command: string, message: string) {
  const ruleHint = command === "rules" ? " Use matlas inspect-rule <ID> for full rule metadata." : "";
  return new Error(`${message}. Usage: ${commandUsage(command)}. Run \`matlas ${command} --help\` for arguments and options.${ruleHint}`);
}

function knownCommand(command: string) {
  if (!Object.hasOwn(commandCatalog, command)) {
    throw new Error(`Unknown MonoAtlas command: ${command}. Run \`matlas --help\` to list commands.`);
  }
  return command;
}

interface ParsedCommand {
  command: string;
  format?: "text" | "json";
  output: OutputOptions;
  forwarded: string[];
  detailed: boolean;
  watchCheck: boolean;
  scope?: { mode: "selected"; owners: string[] } | { mode: "affected"; paths: string[] };
  execution?: Partial<Record<"concurrency" | "memoryBudgetMb" | "workerMemoryMb" | "timeoutMs", number>>;
  cacheDirectory?: string;
  gitBase?: string;
}

type ParsedVersion = { command: "version"; forwarded: never[]; helpCommand?: undefined };

type CommandDefinition = (typeof commandCatalog)[keyof typeof commandCatalog];
interface ArgumentState {
  command: string;
  definition: CommandDefinition;
  root: string;
  format?: string;
  output: RawOutput;
  detailed: boolean;
  watchCheck: boolean;
  forwarded: string[];
  owners: string[];
  affectedPaths: string[];
  baseRevisions: string[];
  execution: NonNullable<ParsedCommand["execution"]>;
  cacheDirectory?: string;
  gitBase?: string;
}

function assignExecutionValue(flag: string, value: string, state: ArgumentState): void {
  if (positiveIntegerFlags.has(flag)) {
    if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
      throw argumentError(state.command, `${flag} must be a positive integer`);
    }
    const property = ({
      "--workers": "concurrency",
      "--memory-budget": "memoryBudgetMb",
      "--worker-memory": "workerMemoryMb",
      "--timeout": "timeoutMs",
    } as const)[flag];
    if (!property) throw argumentError(state.command, "Unknown execution option: " + flag);
    if (Object.hasOwn(state.execution, property)) throw argumentError(state.command, `${flag} may only be specified once`);
    state.execution[property] = Number(value);
  } else if (flag === "--owner") state.owners.push(value);
  else if (flag === "--affected") state.affectedPaths.push(value);
  else if (flag === "--since") state.baseRevisions.push(value);
  else if (flag === "--analysis-cache") {
    if (state.cacheDirectory !== undefined) throw argumentError(state.command, `${flag} may only be specified once`);
    state.cacheDirectory = path.resolve(state.root, value);
  }
}

function assignValue(flag: string, argument: string, inline: string | undefined, value: string, state: ArgumentState, presentation: boolean): void {
  if (presentation) {
    const field = flag.slice(2);
    if (field !== "output" && field !== "select" && field !== "offset" && field !== "limit") {
      throw argumentError(state.command, `Unknown output option: ${flag}`);
    }
    state.output[field] = value;
  } else if (flag === "--format") {
    if (state.format !== undefined) throw argumentError(state.command, "--format may only be specified once");
    state.format = value;
  } else if (analysisCommands.has(state.command) && analysisValueFlags.has(flag)) {
    assignExecutionValue(flag, value, state);
  } else if (flag === "--file" && state.command === "lint") state.forwarded.push(flag, value);
  else if (inline === undefined) state.forwarded.push(argument, value);
  else state.forwarded.push(argument);
}

function parseArgumentAt(args: string[], index: number, state: ArgumentState): number {
  const argument = args[index];
  const { command, definition } = state;
  if (argument === "--" && definition.passthrough) {
    state.forwarded.push(...args.slice(index));
    return args.length;
  }
  if (!argument.startsWith("-")) {
    if (!definition.passthrough && definition.arguments.length === 0) {
      throw argumentError(command, `Unexpected matlas ${command} argument: ${argument}`);
    }
    state.forwarded.push(argument);
    return index;
  }
  const [flag, inline] = argument.split(/=(.*)/s);
  const localOption = Object.hasOwn(definition.options, flag) ? definition.options[flag] : undefined;
  const presentation = Object.hasOwn(presentationOptions, flag) && !(command === "rules" && ["--limit", "--offset"].includes(flag));
  const option = localOption ?? (presentation ? presentationOptions[flag] : undefined);
  if (!option) {
    if (!definition.passthrough || ownedFlags.has(flag)) throw argumentError(command, `Unknown matlas ${command} option: ${argument}`);
    state.forwarded.push(argument);
    return index;
  }
  if (presentation && Object.hasOwn(state.output, flag.slice(2))) throw argumentError(command, `${flag} may only be specified once`);
  if (!option.value) {
    if (inline !== undefined) throw argumentError(command, `${flag} does not take a value`);
    if (presentation && flag === "--full") state.output.full = true;
    else if (flag === "--detailed") state.detailed = true;
    else if (command === "watch" && flag === "--check") state.watchCheck = true;
    else state.forwarded.push(argument);
    return index;
  }
  const value = inline ?? args[index + 1];
  if ((value === undefined || value === "" && flag !== "--select") || (value.startsWith("-") && !(flag === "--design" && value === "-"))) {
    throw argumentError(command, `${flag} requires ${option.value}`);
  }
  assignValue(flag, argument, inline, value, state, presentation);
  return inline === undefined ? index + 1 : index;
}

function resolveScope(state: ArgumentState): ParsedCommand["scope"] {
  if (state.baseRevisions.length > 1) throw argumentError(state.command, "--since may only be specified once");
  if (state.baseRevisions.length && (state.owners.length || state.affectedPaths.length)) {
    throw argumentError(state.command, "--since is mutually exclusive with --owner and --affected");
  }
  if (state.owners.length && state.affectedPaths.length) throw argumentError(state.command, "--owner and --affected are mutually exclusive");
  let scope: ParsedCommand["scope"] = state.owners.length ? { mode: "selected", owners: state.owners }
    : state.affectedPaths.length ? { mode: "affected", paths: state.affectedPaths } : undefined;
  if (state.baseRevisions.length) {
    try {
      const diff = readChangedRepositoryPaths({ root: state.root, revision: state.baseRevisions[0] });
      scope = { mode: "affected", paths: diff.paths };
      state.gitBase = diff.baseRevision;
    } catch (error) {
      throw argumentError(state.command, error instanceof Error ? error.message : String(error));
    }
  }
  return scope;
}

function finishArguments(state: ArgumentState): ParsedCommand {
  if (state.format !== undefined && state.format !== "text" && state.format !== "json") {
    throw argumentError(state.command, '--format must be either "text" or "json"');
  }
  let validated;
  try {
    validated = validateOutputOptions({ command: state.command, output: state.output, format: state.format, forwarded: state.forwarded });
  } catch (error) {
    throw argumentError(state.command, error instanceof Error ? error.message : String(error));
  }
  const scope = resolveScope(state);
  return {
    command: state.command,
    output: validated.output,
    format: validated.format,
    detailed: state.detailed,
    watchCheck: state.watchCheck,
    forwarded: state.forwarded,
    scope,
    execution: Object.keys(state.execution).length ? state.execution : undefined,
    cacheDirectory: state.cacheDirectory,
    ...(state.gitBase ? { gitBase: state.gitBase } : {}),
  };
}

export function parseArguments(argv: readonly string[], { root = process.cwd() } = {}): ParsedCommand | ParsedVersion | NonNullable<ReturnType<typeof resolveHelpRoute>> {
  if (argv.length === 1 && argv[0] === "--version") return { command: "version", forwarded: [] };
  const help = resolveHelpRoute(argv);
  if (help) return help;
  const args = [...argv];
  const explicitCommand = args[0] && !args[0].startsWith("-");
  const command = explicitCommand ? knownCommand(args.splice(0, 1)[0]) : "check";
  const definition = commandCatalog[command];
  const state: ArgumentState = {
    command, definition, root, output: {}, detailed: false, watchCheck: false, forwarded: [], owners: [], affectedPaths: [],
    baseRevisions: [], execution: {},
  };
  for (let index = 0; index < args.length; index += 1) index = parseArgumentAt(args, index, state);
  return finishArguments(state);
}
