import { browserOperationCatalog } from "@explorer/features/operations/ui/operation-catalog.js";

interface Selection { command: string; form?: string; }

export function readOperationQuery(query: URLSearchParams): { selection: Selection; search: string; testTopic: string; helpTopic: string; planTopic: string; positionals: Record<string, string>; options: Record<string, string | boolean | string[]> } {
  const wantedCommand = query.get("command") ?? "check";
  const command = Object.hasOwn(browserOperationCatalog.commands, wantedCommand) ? wantedCommand : "check";
  const commandDefinition = browserOperationCatalog.commands[command];
  const form = commandDefinition.forms?.find((entry) => entry.id === query.get("form"))?.id;
  const topic = query.get("topic") ?? "";
  const testTopic = Object.hasOwn(browserOperationCatalog.topics.tests, topic) ? topic : "inspect";
  const allowedOptions = command === "tests" ? browserOperationCatalog.topics.tests[testTopic].options ?? commandDefinition.options : commandDefinition.options;
  const plan = query.get("plan") ?? "";
  const planTopic = Object.hasOwn(browserOperationCatalog.topics.plan, plan) ? plan : Object.keys(browserOperationCatalog.topics.plan)[0];
  const schema = [...commandDefinition.arguments, ...(commandDefinition.forms ?? []).flatMap((entry) => entry.arguments)];
  const options: Record<string, string | boolean | string[]> = {};
  for (const [key, value] of query.entries()) {
    const flag = key.startsWith("-") ? key : `--${key}`;
    if (!Object.hasOwn(allowedOptions, flag)) continue;
    const definition = allowedOptions[flag];
    if (definition.kind === "boolean") options[flag] = value !== "false";
    else if (definition.repeatable) options[flag] = [...(Array.isArray(options[flag]) ? options[flag] : []), value];
    else options[flag] = value;
  }
  const positionals: Record<string, string> = {};
  for (const [key, value] of query.entries()) {
    if (!key.startsWith("arg.")) continue;
    const name = key.slice(4);
    const argument = schema.find((entry) => entry.name.replace(/[<>[\]]/g, "") === name);
    if (argument) positionals[argument.name] = value;
  }
  return {
    selection: { command, form },
    search: query.get("q") ?? "",
    testTopic,
    helpTopic: query.get("topic") ?? "",
    planTopic,
    positionals,
    options,
  };
}

export function operationQuery(state: ReturnType<typeof readOperationQuery>): string {
  const { selection, search, testTopic, helpTopic, planTopic, positionals, options } = state;
  const query = new URLSearchParams({ command: selection.command });
  if (selection.form) query.set("form", selection.form);
  if (search) query.set("q", search);
  if (selection.command === "tests") query.set("topic", testTopic);
  if (selection.command === "help" && helpTopic) query.set("topic", helpTopic);
  if (selection.command === "plan") query.set("plan", planTopic);
  for (const [name, value] of Object.entries(positionals)) {
    if (value) query.set(`arg.${name.replace(/[<>[\]]/g, "")}`, value);
  }
  for (const [flag, value] of Object.entries(options)) {
    const values = Array.isArray(value) ? value : [value];
    for (const item of values) if (item) query.append(flag, String(item));
  }
  return query.size === 1 && selection.command === "check" ? "" : query.toString();
}
