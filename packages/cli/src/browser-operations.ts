import { type BrowserOperationMutation, type CommandDefinition, type CommandOption, commandCatalog, presentationOptions } from "#cli/command-catalog.js";
import { helpGroups, outputTopic, testingTopics } from "#cli/presentation/help-topics.js";
import { planRequestTopics } from "#cli/presentation/plan-requests.js";

export type { FastifyRouteInspection as BrowserFastifyRouteInspection } from "@monoatlas/analyzer/http";

export interface BrowserOperationArgument {
  name: string;
  description: string;
  required: boolean;
  repeatable: boolean;
}

export interface BrowserOperationOption {
  value?: string;
  description: string;
  repeatable: boolean;
  kind: "boolean" | "number" | "path" | "json-pointer" | "choice" | "text";
  choices?: string[];
}

export type { BrowserOperationMutation } from "#cli/command-catalog.js";

export interface BrowserCommandForm {
  id: string;
  summary: string;
  usage: string;
  arguments: BrowserOperationArgument[];
  requiredOptions?: string[];
}

export interface BrowserOperationCommand {
  group?: string;
  summary: string;
  usage: string;
  arguments: BrowserOperationArgument[];
  options: Record<string, BrowserOperationOption>;
  examples: string[];
  notes: string[];
  mutation: BrowserOperationMutation;
  outputWrites?: boolean;
  forms?: BrowserCommandForm[];
  passthrough?: boolean;
}

export interface BrowserOperationTopic {
  summary: string;
  usage: string[];
  flags?: string[];
  options?: Record<string, BrowserOperationOption>;
  examples: string[];
  notes: string[];
  mutation?: BrowserOperationMutation;
}

export interface BrowserPlanTopic {
  summary: string;
  examples: Array<Record<string, unknown>>;
  notes: string[];
  mutation: BrowserOperationMutation;
}

export interface BrowserOperationCatalog {
  groups: Record<string, string>;
  commands: Record<string, BrowserOperationCommand>;
  topics: {
    tests: Record<string, BrowserOperationTopic>;
    plan: Record<string, BrowserPlanTopic>;
    help: { groups: string[]; output: BrowserOperationTopic };
    output: BrowserOperationTopic;
  };
}

const helpOption = { description: "Show help for this command.", kind: "boolean", repeatable: false };
const analysisCommands = new Set(["check", "lint", "repo", "typecheck", "dead-code"]);
const repeatableArchitectureOptions = new Set(["--preset", "--layer", "--decision", "--feature-decision", "--extension"]);
const repeatableRouteOptions = new Set(["--adopt", "--adopt-weaker"]);

function optionKind(flag: string, option: CommandOption): BrowserOperationOption["kind"] {
  if (!option.value) return "boolean";
  if (flag === "--select") return "json-pointer";
  if (/^[a-z][a-z0-9-]*(\|[a-z][a-z0-9-]*)+$/.test(option.value)) return "choice";
  if (["N", "MB", "MS"].includes(option.value)) return "number";
  if (/^(FILE|DIR|PATH)(\||$)/.test(option.value)) return "path";
  return "text";
}

function normalizeOptions(source: Record<string, CommandOption>, commandName: string): Record<string, BrowserOperationOption> {
  return Object.fromEntries(Object.entries(source).map(([flag, option]) => {
    const kind = optionKind(flag, option);
    return [flag, {
      ...(option.value ? { value: option.value } : {}),
      description: option.description,
      repeatable: analysisCommands.has(commandName) && ["--owner", "--affected"].includes(flag)
        || ["seed", "reference"].includes(commandName) && repeatableArchitectureOptions.has(flag)
        || commandName === "routes" && repeatableRouteOptions.has(flag),
      kind,
      ...(kind === "choice" && option.value ? { choices: option.value.split("|") } : {}),
    }];
  }));
}

function normalizeArguments(argumentsList: CommandDefinition["arguments"], requiredIndexes?: number[]) {
  return argumentsList.map(({ name, description }, index) => ({
    name,
    description,
    required: requiredIndexes === undefined ? !name.startsWith("[") : requiredIndexes.includes(index),
    repeatable: name.includes("..."),
  }));
}

function normalizeForms(definition: CommandDefinition) {
  return definition.argumentForms?.map((form) => ({
    id: form.id,
    summary: form.summary,
    usage: form.usage,
    arguments: normalizeArguments(definition.arguments, form.requiredArguments ?? []),
    ...(form.requiredOptions ? { requiredOptions: form.requiredOptions } : {}),
  }));
}

function commandOptions(name: string, definition: CommandDefinition) {
  const options = { ...definition.options };
  if (name !== "help") {
    for (const [flag, option] of Object.entries(presentationOptions)) {
      if (name === "report" && flag === "--output") continue;
      if (name === "rules" && ["--offset", "--limit"].includes(flag)) continue;
      options[flag] ??= option;
    }
    options["--help"] = helpOption;
    options["-h"] = helpOption;
  }
  return normalizeOptions(options, name);
}

function normalizeCommand(name: string, definition: CommandDefinition): BrowserOperationCommand {
  const usage = definition.usage ?? [...definition.arguments.map(({ name: argument }) => argument), "[options]"].join(" ");
  const mutation: BrowserOperationMutation = definition.mutation ?? { effect: "read" };
  const options = commandOptions(name, definition);
  return {
    ...(definition.group ? { group: definition.group } : {}),
    summary: definition.summary,
    usage,
    arguments: normalizeArguments(definition.arguments),
    options,
    ...(Object.hasOwn(options, "--output") ? { outputWrites: true } : {}),
    examples: [...definition.examples],
    notes: [...(definition.notes ?? [])],
    mutation,
    ...(normalizeForms(definition) ? { forms: normalizeForms(definition) } : {}),
    ...(definition.passthrough ? { passthrough: true } : {}),
  };
}

function normalizeTestingTopic(topic: string): BrowserOperationTopic {
  const tests = commandCatalog.tests.mutation;
  if (tests?.effect !== "operation") throw new Error("Missing tests operation catalog");
  const mutation = tests.operations[topic] ?? { effect: "read" };
  const flags = [...new Set([
    ...testingTopics[topic].flags,
    "--format",
    ...Object.keys(presentationOptions),
  ])];
  const options = Object.fromEntries(
    flags.map((flag) => [flag, commandCatalog.tests.options[flag] ?? presentationOptions[flag]]),
  );
  return {
    summary: testingTopics[topic].summary,
    usage: testingTopics[topic].usage.map((usage) => usage.trim()),
    flags,
    options: normalizeOptions(options, "tests"),
    examples: [...testingTopics[topic].examples],
    notes: [...testingTopics[topic].notes],
    mutation,
  };
}

async function normalizePlanTopic(topic: string): Promise<BrowserPlanTopic> {
  const definition = planRequestTopics[topic];
  const examples = typeof definition.examples === "function" ? await definition.examples() : definition.examples;
  return {
    summary: definition.summary,
    examples: structuredClone(examples ?? []),
    notes: [...(definition.notes ?? [])],
    mutation: { effect: "conditional", writeWhen: [{ flag: "--save", present: true }] },
  };
}

export async function loadBrowserOperationCatalog(): Promise<BrowserOperationCatalog> {
  const commands = Object.fromEntries(Object.entries(commandCatalog).map(([name, definition]) => [name, normalizeCommand(name, definition)]));
  const tests = Object.fromEntries(Object.keys(testingTopics).map((topic) => [topic, normalizeTestingTopic(topic)]));
  const plan = Object.fromEntries(await Promise.all(Object.keys(planRequestTopics).map(async (topic) => [topic, await normalizePlanTopic(topic)] as const)));

  return {
    groups: { ...helpGroups },
    commands,
    topics: {
      tests,
      plan,
      help: { groups: Object.keys(helpGroups), output: { ...outputTopic } },
      output: { ...outputTopic, options: normalizeOptions(presentationOptions, "output") },
    },
  };
}
