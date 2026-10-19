import { commandCatalog, commandUsage } from "#cli/command-catalog.js";

const ownedFlags = new Set(Object.values(commandCatalog).flatMap(({ options }) => Object.keys(options)));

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

export function parseArguments(argv) {
  const args = [...argv];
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
  const forwarded = [];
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
      forwarded.push(argument);
      continue;
    }
    const value = inline ?? args[++index];
    if (!value || (value.startsWith("-") && !(flag === "--design" && value === "-"))) throw argumentError(command, `${flag} requires ${option.value}`);
    if (flag === "--format") format = value;
    else if (inline === undefined) forwarded.push(argument, value);
    else forwarded.push(argument);
  }
  if (format !== undefined && !["text", "json"].includes(format)) {
    throw argumentError(command, '--format must be either "text" or "json"');
  }
  return { command, format, forwarded };
}
