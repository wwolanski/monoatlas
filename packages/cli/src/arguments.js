const COMMANDS = new Set([
  "check",
  "dead-code",
  "init",
  "inspect-rule",
  "inspect",
  "options",
  "lint",
  "repo",
  "rules",
  "sync",
  "seed",
  "reference",
  "decisions",
  "typecheck",
]);

export function parseArguments(argv) {
  const args = [...argv];
  if (args[0] && !args[0].startsWith("-") && !COMMANDS.has(args[0])) {
    throw new Error(`Unknown RepoAtlas command: ${args[0]}`);
  }
  const command = args[0] && COMMANDS.has(args[0]) ? args.shift() : "check";
  let format;
  const forwarded = [];
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--help" || argument === "-h") {
      return { command: "help", format, forwarded: [] };
    }
    if (argument === "--format") {
      format = args[index + 1];
      index += 1;
      continue;
    }
    if (argument.startsWith("--format=")) {
      format = argument.slice("--format=".length);
      continue;
    }
    forwarded.push(argument);
  }
  if (format !== undefined && !["text", "json"].includes(format)) {
    throw new Error('--format must be either "text" or "json"');
  }
  return { command, format, forwarded };
}
