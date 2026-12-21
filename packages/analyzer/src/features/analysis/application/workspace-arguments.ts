export function workspaceEslintArgumentError(command: string, eslintArgs: readonly string[]): string | null {
  if (!["lint", "check"].includes(command) && !eslintArgs.includes("--fix")) return null;
  const allowed = ["--checks-only", "--eslint-only", ...(command === "lint" ? ["--fix"] : [])];
  const unsupported = eslintArgs.filter((argument) => !allowed.includes(argument));
  if (unsupported.length) return `Workspace analysis does not support forwarded ESLint arguments: ${unsupported.join(" ")}. Configure scope and rule controls in .monoatlas; use --checks-only or --eslint-only, and --fix with lint only.`;
  if (eslintArgs.includes("--checks-only") && eslintArgs.some((argument) => ["--eslint-only", "--fix"].includes(argument))) {
    return "--checks-only cannot be used together with --eslint-only or --fix.";
  }
  return null;
}
