import { commandCatalog, commandUsage } from "#cli/command-catalog.js";
import { helpGroups, testingTopics } from "#cli/presentation/help-topics.js";
import { planRequestTopics } from "#cli/presentation/plan-requests.js";

function knownTopic([topic, ...rest]: string[]) {
  if (!rest.length) return Object.hasOwn(commandCatalog, topic) ||
    Object.hasOwn(helpGroups, topic) || topic === "output";
  if (topic === "tests") return rest.length === 1 && Object.hasOwn(testingTopics, rest[0]);
  if (topic === "plan") return rest.length === 1 && Object.hasOwn(planRequestTopics, rest[0]);
  return false;
}

function helpRoute(path: string[]) {
  return { command: "help" as const, helpCommand: path.length ? path.join(" ") : undefined, forwarded: [] };
}

export function resolveHelpRoute(argv: readonly string[]): ReturnType<typeof helpRoute> | undefined {
  if (!argv.length) return helpRoute([]);
  const separator = argv.indexOf("--");
  const args = separator < 0 ? argv : argv.slice(0, separator);
  const helpFlags = new Set(["--help", "-h"]);
  const hasHelpFlag = args.some((arg) => helpFlags.has(arg));
  const [command] = args;
  if (command !== "help" && !hasHelpFlag) return undefined;

  let path = args.slice(1).filter((arg) => !helpFlags.has(arg));
  if (command === "help") {
    if (separator >= 0) throw new Error(`Unexpected -- in help arguments. Usage: ${commandUsage("help")}`);
    if (!path.length) return helpRoute(hasHelpFlag ? ["help"] : []);
  } else if (command.startsWith("-")) {
    return helpRoute([]);
  } else if (Object.hasOwn(commandCatalog, command)) {
    const [topic] = path;
    if ((command === "tests" && topic && !topic.startsWith("-")) ||
        (command === "plan" && Object.hasOwn(planRequestTopics, topic))) path = [command, topic];
    else path = [command]; // An input file or flags may precede --help.
  } else {
    path.unshift(command);
  }

  const [group, member] = path;
  if (Object.hasOwn(helpGroups, group) && member && commandCatalog[member]?.group === group) {
    path = path.slice(1);
  }
  if (!knownTopic(path)) {
    throw new Error(`Unknown help topic: ${path.join(" ")}. Usage: ${commandUsage("help")}`);
  }
  return helpRoute(path);
}
