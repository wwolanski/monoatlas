import { commandCatalog, commandNotes, commandUsage, presentationOptions } from "#cli/command-catalog.js";
import type { CommandOption } from "#cli/command-catalog.types.js";
import { helpGroups, outputTopic, testingTopics } from "#cli/presentation/help-topics.js";
import { planRequestTopics } from "#cli/presentation/plan-requests.js";

const helpOption = ["-h, --help", "Show help for this topic."];
const outputHint = "Output options: matlas help output";

function rows(entries: string[][]) {
  const width = Math.max(...entries.map(([label]) => label.length));
  return entries.map(([label, description]) => `  ${label.padEnd(width + 2)}${description}`).join("\n");
}

function block(title: string, lines: string[]) {
  return `${title}:\n${lines.map((line) => line ? `  ${line}` : "").join("\n")}`;
}

function optionRows(entries: Record<string, CommandOption>) {
  return rows(Object.entries(entries).map(([flag, option]) =>
    [`${flag}${option.value ? ` ${option.value}` : ""}`, option.description]).concat([helpOption]));
}

function menu(path: string, entries: Record<string, { summary: string }>) {
  return rows(Object.entries(entries).map(([name, { summary }]) => [`matlas help ${path} ${name}`, summary]));
}

function rootHelp() {
  return [
    "MonoAtlas — repository structure, architecture and code quality",
    `Usage:\n${rows([["matlas check [options]", commandCatalog.check.summary]])}\n  matlas <command> [arguments] [options]`,
    `More commands:\n${rows(Object.entries(helpGroups).map(([name, description]) => [`matlas help ${name}`, description]))}`,
    ["Command help: matlas <command> --help    CLI version: matlas --version", outputHint].join("\n"),
  ];
}

function groupHelp(group: string) {
  const commands = Object.fromEntries(Object.entries(commandCatalog).filter(([, definition]) => definition.group === group));
  return [
    `MonoAtlas — ${helpGroups[group]}`,
    block("Usage", [`matlas help ${group} <command>`]),
    `Commands:\n${menu(group, commands)}`,
    "Run commands directly with matlas <command>.",
    ...(group === "setup" ? ["Repository configuration: .monoatlas/config.yaml"] : []),
  ];
}

function outputHelp() {
  return [
    `MonoAtlas — ${outputTopic.summary}`,
    block("Usage", outputTopic.usage),
    `Options:\n${optionRows(presentationOptions)}`,
    block("Examples", outputTopic.examples),
    block("Notes", outputTopic.notes),
    block("Selection and paging", outputTopic.selectionNotes),
  ];
}

async function planHelp(kind: string) {
  const { summary, examples, notes = [] } = planRequestTopics[kind];
  const requests = Array.isArray(examples) ? examples : await examples();
  const filename = `${kind}.request.json`;
  return [
    `MonoAtlas plan — ${summary}`,
    block("Usage", [`matlas plan ${filename} [--save PLAN.json]`]),
    block("Request JSON", [
      `Save one object as ${filename} and adapt the IDs and paths to your repository.`,
      ...requests.flatMap((request) => ["", ...JSON.stringify({ kind, ...request }, null, 2).split("\n")]),
    ]),
    ...(notes.length ? [block("Notes", notes)] : []),
    "Plan options and request kinds: matlas help plan",
  ];
}

function testingHelp(operation: string) {
  const { summary, usage, flags, examples, notes } = testingTopics[operation];
  const command = `matlas tests ${operation}`;
  const options = Object.fromEntries([...flags, "--format"].map((flag) => [flag, commandCatalog.tests.options[flag]]));
  return [
    `${command} — ${summary}`,
    block("Usage", usage.map((args) => [command, args, "[--format text|json]"].filter(Boolean).join(" "))),
    `Options:\n${optionRows(options)}`,
    block("Examples", examples.map((args) => args ? `${command} ${args}` : command)),
    block("Notes", notes),
    outputHint,
  ];
}

async function commandHelp(command: string) {
  const definition = commandCatalog[command];
  const notes = await commandNotes(command);
  const options: Record<string, CommandOption> = command === "tests" ? {} : { ...definition.options };
  if (command === "report") {
    for (const flag of ["--full", "--select", "--offset", "--limit"]) options[flag] = presentationOptions[flag];
  }
  const topics = command === "tests" ? `Operations:\n${menu(command, testingTopics)}` :
    command === "plan" ? `Request kinds:\n${menu(command, planRequestTopics)}` : undefined;
  return [
    `matlas ${command} — ${definition.summary}`,
    block("Usage", [commandUsage(command)]),
    ...(definition.arguments.length ? [`Arguments:\n${rows(definition.arguments.map(({ name, description }) => [name, description]))}`] : []),
    ...(topics ? [topics] : []),
    `Options:\n${optionRows(options)}`,
    block("Examples", definition.examples),
    block("Notes", notes),
    ...(command === "help" ? [] : [outputHint]),
  ];
}

export async function printHelp(write: (message: string) => void, target?: string): Promise<void> {
  const [command, topic] = target?.split(" ") ?? [];
  let sections;
  if (!command) sections = rootHelp();
  else if (Object.hasOwn(helpGroups, command)) sections = groupHelp(command);
  else if (command === "output") sections = outputHelp();
  else if (command === "tests" && topic) sections = testingHelp(topic);
  else if (command === "plan" && topic) sections = await planHelp(topic);
  else sections = await commandHelp(command);
  write(sections.join("\n\n"));
}
