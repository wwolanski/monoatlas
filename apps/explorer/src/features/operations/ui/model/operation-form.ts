import type { OperationItem, OptionValues } from "@explorer/features/operations/ui/model/operation-form.types.js";

import type { BrowserOperationCatalog, BrowserOperationCommand, BrowserOperationOption } from "@monoatlas/cli/operations";


export function makeOperationItems(catalog: BrowserOperationCatalog): OperationItem[] {
  const items: OperationItem[] = Object.entries(catalog.commands).map(([command, definition]) => ({
    id: `command:${command}`, command, title: command, description: definition.summary,
    group: definition.group ?? "Other", kind: "command" as const,
  }));
  for (const [topic, definition] of Object.entries(catalog.topics.tests)) {
    items.push({ id: `tests:${topic}`, command: "tests", title: `tests ${topic}`, description: definition.summary, group: catalog.commands.tests?.group ?? "verify", topic, kind: "test-topic" });
  }
  for (const group of catalog.topics.help.groups) {
    items.push({ id: `help:${group}`, command: "help", title: `help ${group}`, description: `Show ${group} commands and options.`, group: "help", topic: group, kind: "help-topic" });
  }
  items.push({ id: "help:output", command: "help", title: "help output", description: catalog.topics.help.output.summary, group: "help", topic: "output", kind: "help-topic" });
  for (const command of Object.keys(catalog.commands)) {
    items.push({ id: `help-command:${command}`, command: "help", title: `help ${command}`, description: `Show ${command} command help.`, group: "help", topic: command, kind: "help-topic" });
  }
  for (const topic of Object.keys(catalog.topics.tests)) {
    items.push({ id: `help-tests:${topic}`, command: "help", title: `help tests ${topic}`, description: `Show help for tests ${topic}.`, group: "help", topic: `tests ${topic}`, kind: "help-topic" });
  }
  for (const [topic, definition] of Object.entries(catalog.topics.plan)) {
    items.push({ id: `plan:${topic}`, command: "plan", title: `plan · ${topic}`, description: definition.summary, group: catalog.commands.plan?.group ?? "changes", topic, kind: "plan-topic" });
    items.push({ id: `help-plan:${topic}`, command: "help", title: `help plan ${topic}`, description: `Show help for the ${topic} plan request.`, group: "help", topic: `plan ${topic}`, kind: "help-topic" });
  }
  return items;
}

export function visibleMutation(
  command: BrowserOperationCommand,
  options: OptionValues,
  topicMutation?: BrowserOperationCommand["mutation"],
  operationName?: string,
): boolean {
  const outputPath = typeof options["--output"] === "string" && Boolean(options["--output"]);
  if (command.outputWrites && outputPath) return true;
  if (command.mutation.effect === "operation" && operationName) {
    const operation = command.mutation.operations?.[operationName];
    if (operation?.effect === "write") return true;
    if (operation?.effect === "execute" && operation.mayWrite) return true;
  }
  const mutation = topicMutation ?? command.mutation;
  if (mutation.effect === "write") return true;
  if (mutation.effect === "execute") return mutation.mayWrite === true;
  if (mutation.effect === "operation") return false;
  if (mutation.effect !== "conditional") return false;
  return (mutation.writeWhen ?? []).every(({ flag, present }) => Boolean(options[flag]) === present);
}

export function visibleOptionEntries(
  commandName: string,
  command: BrowserOperationCommand,
  topic: { flags?: string[]; options?: Record<string, BrowserOperationOption> } | undefined,
): Array<[string, BrowserOperationOption]> {
  const options = commandName === "tests" && topic?.options ? topic.options : command.options;
  return Object.entries(options);
}

function optionValues(option: BrowserOperationOption, raw: string | boolean | string[] | undefined): string[] {
  if (Array.isArray(raw)) return raw.filter(Boolean);
  if (typeof raw === "string" && raw.trim()) return [raw];
  if (option.kind === "boolean" && raw === true) return [""];
  return [];
}

export function toArgs(
  commandName: string,
  command: BrowserOperationCommand,
  formName: string,
  positionals: Record<string, string>,
  options: OptionValues,
  testTopic: string,
  helpTopic: string,
): string[] {
  const form = command.forms?.find((candidate) => candidate.id === formName);
  const argumentsSchema = form?.arguments ?? command.arguments;
  const filteredArguments = commandName === "help" || (commandName === "inspect-rule" && formName !== "builtin")
    ? [] : commandName === "tests" ? argumentsSchema.slice(1) : argumentsSchema;
  const args = [commandName];
  if (commandName === "tests") args.push(testTopic);
  if (commandName === "help" && helpTopic) args.push(...helpTopic.split(" "));
  for (const argument of filteredArguments) {
    for (const value of (positionals[argument.name] ?? "").split("\n").filter(Boolean)) args.push(value);
  }
  for (const [flag, option] of Object.entries(command.options)) {
    for (const value of optionValues(option, options[flag])) {
      args.push(flag);
      if (option.kind !== "boolean") args.push(value);
    }
  }
  return args;
}

function shellQuote(argument: string): string {
  if (/^[A-Za-z0-9_./:=+-]+$/.test(argument)) return argument;
  return `'${argument.replaceAll("'", "'\\''")}'`;
}

export function argsPreview(args: string[]): string {
  return ["npm", "exec", "--no", "--", "matlas", ...args].map(shellQuote).join(" ");
}
