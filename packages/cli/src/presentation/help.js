import { commandCatalog, commandNotes, commandUsage, presentationOptions } from "#cli/command-catalog.js";
import { helpGroups, testingTopics } from "#cli/presentation/help-topics.js";
import { planRequestTopics } from "#cli/presentation/plan-requests.js";

const helpOption = ["-h, --help", "Show help for this topic."];
const outputHint = "Output options: repoatlas help output";

function rows(entries) {
  const width = Math.max(...entries.map(([label]) => label.length));
  return entries.map(([label, description]) => `  ${label.padEnd(width + 2)}${description}`).join("\n");
}

function block(title, lines) {
  return `${title}:\n${lines.map((line) => line ? `  ${line}` : "").join("\n")}`;
}

function optionRows(entries) {
  return rows(Object.entries(entries).map(([flag, option]) =>
    [`${flag}${option.value ? ` ${option.value}` : ""}`, option.description]).concat([helpOption]));
}

function menu(path, entries) {
  return rows(Object.entries(entries).map(([name, { summary }]) => [`repoatlas help ${path} ${name}`, summary]));
}

function rootHelp() {
  return [
    "RepoAtlas — repository structure, architecture and code quality",
    `Usage:\n${rows([["repoatlas check [options]", commandCatalog.check.summary]])}\n  repoatlas <command> [arguments] [options]`,
    `More commands:\n${rows(Object.entries(helpGroups).map(([name, description]) => [`repoatlas help ${name}`, description]))}`,
    ["Command help: repoatlas <command> --help", outputHint].join("\n"),
  ];
}

function groupHelp(group) {
  const commands = Object.fromEntries(Object.entries(commandCatalog).filter(([, definition]) => definition.group === group));
  return [
    `RepoAtlas — ${helpGroups[group]}`,
    block("Usage", [`repoatlas help ${group} <command>`]),
    `Commands:\n${menu(group, commands)}`,
    "Run commands directly with repoatlas <command>.",
    ...(group === "setup" ? ["Repository configuration: .repoatlas/config.yaml"] : []),
  ];
}

function outputHelp() {
  return [
    "RepoAtlas — select, page and save command output",
    block("Usage", [
      "repoatlas <command> [arguments] --output FILE",
      "repoatlas <command> [arguments] --full",
      "repoatlas <command> [arguments] --select POINTER [--offset N] [--limit N]",
      "repoatlas report <file> [--select POINTER] [--offset N] [--limit N]",
    ]),
    `Options:\n${optionRows(presentationOptions)}`,
    block("Examples", [
      "repoatlas check --since HEAD --output /tmp/check.json",
      "repoatlas report /tmp/check.json --select /diagnostics --limit 10",
      "repoatlas report /tmp/check.json --select /diagnostics --offset 10 --limit 10",
    ]),
    block("Notes", [
      "Large responses use a bounded preview by default, including with --format json. Use --full for the entire response in the selected format.",
      "Choose one of --output, --full or selection/paging. Use JSON format with --output, --select or paging.",
      "Use --output to capture the complete JSON at an unused path. Capture reports outside the repository when comparing revisions.",
      "For commands that write files or execute tests, capture with --output and browse with repoatlas report. Choose a path separate from files the plan or test runner creates.",
      "With init, file output and selection/paging require --proposal. With plan --save, use distinct paths for the plan and report.",
    ]),
    block("Selection and paging", [
      "Use --select and paging on read-only commands, dry runs or saved reports.",
      "Escape ~ as ~0 and / as ~1 within a pointer segment. For example, /a~1b selects the key a/b.",
      "Pages use repoatlas.output-page/v1. The selected collection keeps its type under value. Oversized entries show their child pointer.",
      "Use nextOffset for the next page. A null nextOffset marks the final page.",
      "Object keys follow JSON source order, with integer-index keys ordered numerically first. Offset and limit slice long strings in UTF-16 code units.",
      "The default offset is 0 and page size is 12, up to 50. The rules command has separate search and paging options.",
    ]),
  ];
}

async function planHelp(kind) {
  const { summary, examples, notes = [] } = planRequestTopics[kind];
  const requests = Array.isArray(examples) ? examples : await examples();
  const filename = `${kind}.request.json`;
  return [
    `RepoAtlas plan — ${summary}`,
    block("Usage", [`repoatlas plan ${filename} [--save PLAN.json]`]),
    block("Request JSON", [
      `Save one object as ${filename} and adapt the IDs and paths to your repository.`,
      ...requests.flatMap((request) => ["", ...JSON.stringify({ kind, ...request }, null, 2).split("\n")]),
    ]),
    ...(notes.length ? [block("Notes", notes)] : []),
    "Plan options and request kinds: repoatlas help plan",
  ];
}

function testingHelp(operation) {
  const { summary, usage, flags, examples, notes } = testingTopics[operation];
  const command = `repoatlas tests ${operation}`;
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

async function commandHelp(command) {
  const definition = commandCatalog[command];
  const notes = await commandNotes(command);
  const options = command === "tests" ? {} : { ...definition.options };
  if (command === "report") {
    for (const flag of ["--full", "--select", "--offset", "--limit"]) options[flag] = presentationOptions[flag];
  }
  const topics = command === "tests" ? `Operations:\n${menu(command, testingTopics)}` :
    command === "plan" ? `Request kinds:\n${menu(command, planRequestTopics)}` : undefined;
  return [
    `repoatlas ${command} — ${definition.summary}`,
    block("Usage", [commandUsage(command)]),
    ...(definition.arguments.length ? [`Arguments:\n${rows(definition.arguments.map(({ name, description }) => [name, description]))}`] : []),
    ...(topics ? [topics] : []),
    `Options:\n${optionRows(options)}`,
    block("Examples", definition.examples),
    block("Notes", notes),
    ...(command === "help" ? [] : [outputHint]),
  ];
}

export async function printHelp(write, target) {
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
