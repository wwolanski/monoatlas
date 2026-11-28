import { commandCatalog, commandNotes, commandUsage } from "#cli/command-catalog.js";

function rows(entries) {
  const width = Math.max(...entries.map(([label]) => label.length));
  return entries.map(([label, description]) => `  ${label.padEnd(width + 2)}${description}`).join("\n");
}

export async function printHelp(write, command) {
  if (command) {
    const definition = commandCatalog[command];
    const notes = await commandNotes(command);
    const options = Object.entries(definition.options).map(([flag, option]) =>
      [`${flag}${option.value ? ` ${option.value}` : ""}`, option.description]);
    options.push(["-h, --help", "Show help for this command without running it."]);
    write([
      `repoatlas ${command} — ${definition.summary}`,
      `Usage:\n  ${commandUsage(command)}`,
      ...(definition.arguments.length ? [`Arguments:\n${rows(definition.arguments.map(({ name, description }) => [name, description]))}`] : []),
      `Options:\n${rows(options)}`,
      `Examples:\n${definition.examples.map((example) => `  ${example}`).join("\n")}`,
      ...(definition.requestExamples ? [
        `Request JSON (save one object in <request.json>):\n${definition.requestExamples.map(({ description, request }) =>
          `  ${description}:\n${JSON.stringify(request, null, 2).split("\n").map((line) => `    ${line}`).join("\n")}`).join("\n\n")}`,
      ] : []),
      `Notes:\n${notes.map((note) => `  ${note}`).join("\n")}`,
      `See also: repoatlas --help; repoatlas help ${command}`,
    ].join("\n\n"));
    return;
  }

  const groups = new Map();
  for (const [name, definition] of Object.entries(commandCatalog)) {
    const label = [`repoatlas ${name}`, ...definition.arguments.map(({ name: argument }) => argument)].join(" ");
    if (!groups.has(definition.group)) groups.set(definition.group, []);
    groups.get(definition.group).push([label, definition.summary]);
  }
  write([
    "RepoAtlas — repository quality and architecture",
    "Usage:\n  repoatlas <command> [arguments] [options]",
    ...[...groups].map(([group, entries]) => `${group}:\n${rows(entries)}`),
    "Command help:\n  repoatlas <command> --help\n  repoatlas help <command>\n  Shows that command's arguments, options, defaults and examples. -h also works.",
    "Configuration files:\n  .repoatlas/config.yaml declares workspaces, application/package owners and tooling.\n  Reference sections with !include config/<name>.yaml to keep them under .repoatlas/config/.\n  Tool inputs use tooling.paths.source; repository rule controls use tooling.rules.\n  These are file settings. CLI options are listed in each command's help.\n  Run repoatlas init to prepare configuration for an existing repository.",
    "Agent workflow:\n  1. Discover commands with help, architecture choices with decisions, and rule controls with inspect-rule <ID>.\n  2. Use seed for a new project or init for an existing repository, then run check --format json.\n  3. Start a code change with context <path> or context --symbol NAME. Use the reported symbols and locations in CodeGraph to trace calls. Use inspect/options <path> for detailed architecture choices.\n  4. Use plan --help for request JSON examples, then plan --save, validate-plan, apply --dry-run and apply.\n  5. Use check --since HEAD for working-tree changes. Compare saved base and current analysis JSON with review, then run the indicated behavior tests. recover-plan restores an interrupted change.\n  Rule controls and architecture changes outside the supported planner require manual .repoatlas/config.yaml edits and matching code changes.\n  sync reconciles declared tooling metadata while preserving authored values and owner assignments.",
  ].join("\n\n"));
}
