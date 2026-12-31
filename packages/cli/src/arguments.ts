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

export function parseArguments(argv: readonly string[], { root = process.cwd() } = {}): ParsedCommand | ParsedVersion | NonNullable<ReturnType<typeof resolveHelpRoute>> {
  if (argv.length === 1 && argv[0] === "--version") return { command: "version", forwarded: [] };
  const help = resolveHelpRoute(argv);
  if (help) return help;
  const args = [...argv];
  const explicitCommand = args[0] && !args[0].startsWith("-");
  const command = explicitCommand ? knownCommand(args.splice(0, 1)[0]) : "check";
  const definition = commandCatalog[command];
  let format;
  const output: RawOutput = {};
  let detailed = false;
  let watchCheck = false;
  const forwarded = [];
  const owners = [];
  const affectedPaths = [];
  const baseRevisions = [];
  const execution: NonNullable<ParsedCommand["execution"]> = {};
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
        throw argumentError(command, `Unexpected matlas ${command} argument: ${argument}`);
      }
      forwarded.push(argument);
      continue;
    }
    const [flag, inline] = argument.split(/=(.*)/s);
    const localOption = Object.hasOwn(definition.options, flag) ? definition.options[flag] : undefined;
    const presentation = Object.hasOwn(presentationOptions, flag) && !(command === "rules" && ["--limit", "--offset"].includes(flag));
    const option = localOption ?? (presentation ? presentationOptions[flag] : undefined);
    if (!option) {
      if (!definition.passthrough || ownedFlags.has(flag)) {
        throw argumentError(command, `Unknown matlas ${command} option: ${argument}`);
      }
      forwarded.push(argument);
      continue;
    }
    if (presentation && Object.hasOwn(output, flag.slice(2))) throw argumentError(command, `${flag} may only be specified once`);
    if (!option.value) {
      if (inline !== undefined) throw argumentError(command, `${flag} does not take a value`);
      if (presentation && flag === "--full") output.full = true;
      else if (flag === "--detailed") detailed = true;
      else if (command === "watch" && flag === "--check") watchCheck = true;
      else forwarded.push(argument);
      continue;
    }
    const value = inline ?? args[++index];
    if ((value === undefined || value === "" && flag !== "--select") || (value.startsWith("-") && !(flag === "--design" && value === "-"))) throw argumentError(command, `${flag} requires ${option.value}`);
    if (presentation) {
      const field = flag.slice(2);
      if (field !== "output" && field !== "select" && field !== "offset" && field !== "limit") {
        throw argumentError(command, `Unknown output option: ${flag}`);
      }
      output[field] = value;
    }
    else if (flag === "--format") {
      if (format !== undefined) throw argumentError(command, "--format may only be specified once");
      format = value;
    }
    else if (analysisCommands.has(command) && analysisValueFlags.has(flag)) {
      if (positiveIntegerFlags.has(flag)) {
        if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
          throw argumentError(command, `${flag} must be a positive integer`);
        }
        const property = ({
          "--workers": "concurrency",
          "--memory-budget": "memoryBudgetMb",
          "--worker-memory": "workerMemoryMb",
          "--timeout": "timeoutMs",
        } as const)[flag];
        if (!property) throw argumentError(command, `Unknown execution option: ${flag}`);
        if (Object.hasOwn(execution, property)) throw argumentError(command, `${flag} may only be specified once`);
        execution[property] = Number(value);
      } else if (flag === "--owner") owners.push(value);
      else if (flag === "--affected") affectedPaths.push(value);
      else if (flag === "--since") baseRevisions.push(value);
      else if (flag === "--analysis-cache") {
        if (cacheDirectory !== undefined) throw argumentError(command, `${flag} may only be specified once`);
        cacheDirectory = path.resolve(root, value);
      }
    } else if (flag === "--file" && command === "lint") forwarded.push(flag, value);
    else if (inline === undefined) forwarded.push(argument, value);
    else forwarded.push(argument);
  }
  if (format !== undefined && format !== "text" && format !== "json") {
    throw argumentError(command, '--format must be either "text" or "json"');
  }
  let validated;
  try {
    validated = validateOutputOptions({ command, output, format, forwarded });
  } catch (error) {
    throw argumentError(command, error instanceof Error ? error.message : String(error));
  }
  if (baseRevisions.length > 1) throw argumentError(command, "--since may only be specified once");
  if (baseRevisions.length && (owners.length || affectedPaths.length)) {
    throw argumentError(command, "--since is mutually exclusive with --owner and --affected");
  }
  if (owners.length && affectedPaths.length) {
    throw argumentError(command, "--owner and --affected are mutually exclusive");
  }
  let scope: ParsedCommand["scope"] = owners.length ? { mode: "selected", owners } : affectedPaths.length ? { mode: "affected", paths: affectedPaths } : undefined;
  if (baseRevisions.length) {
    try {
      const diff = readChangedRepositoryPaths({ root, revision: baseRevisions[0] });
      scope = { mode: "affected", paths: diff.paths };
      gitBase = diff.baseRevision;
    } catch (error) {
      throw argumentError(command, error instanceof Error ? error.message : String(error));
    }
  }
  return {
    command,
    output: validated.output,
    format: validated.format,
    detailed,
    watchCheck,
    forwarded,
    scope,
    execution: Object.keys(execution).length ? execution : undefined,
    cacheDirectory,
    ...(gitBase ? { gitBase } : {}),
  };
}
