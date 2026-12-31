export function workspaceLintFiles(args: readonly string[]): string[] {
  const files: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--file" && args[index + 1] !== undefined) files.push(args[++index]);
  }
  return files;
}

export function workspaceLintFlags(args: readonly string[]): string[] {
  const flags: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--file") { index += 1; continue; }
    flags.push(args[index]);
  }
  return flags;
}

export function workspaceEslintArgumentError(command: string, eslintArgs: readonly string[]): string | null {
  if (!["lint", "check"].includes(command) && !eslintArgs.includes("--fix") && !eslintArgs.includes("--file")) return null;
  const allowed = ["--checks-only", "--eslint-only", ...(command === "lint" ? ["--fix"] : [])];
  if (eslintArgs.includes("--file")) {
    if (command !== "lint" || !eslintArgs.includes("--eslint-only")) return "--file requires lint --eslint-only.";
    for (let index = 0; index < eslintArgs.length; index += 1) {
      if (eslintArgs[index] !== "--file") continue;
      const file = eslintArgs[++index];
      if (!file || file.startsWith("-") || /[*?\[\]{}!]/.test(file)) return "--file requires a literal repository file path without glob patterns.";
    }
  }
  const unsupported = workspaceLintFlags(eslintArgs).filter((argument) => !allowed.includes(argument));
  if (unsupported.length) return `Workspace analysis does not support forwarded ESLint arguments: ${unsupported.join(" ")}. Configure scope and rule controls in .monoatlas; use --checks-only or --eslint-only, and --fix with lint only.`;
  if (eslintArgs.includes("--checks-only") && eslintArgs.some((argument) => ["--eslint-only", "--fix"].includes(argument))) {
    return "--checks-only cannot be used together with --eslint-only or --fix.";
  }
  return null;
}
