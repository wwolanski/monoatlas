function writesDuringCommand(command, forwarded) {
  const dryRun = forwarded.includes("--dry-run");
  switch (command) {
    case "seed": return !dryRun && !forwarded.includes("--list-presets");
    case "sync":
    case "apply":
    case "recover-plan": return !dryRun;
    case "lint": return forwarded.includes("--fix");
    case "plan": return forwarded.some((argument) => argument === "--save" || argument.startsWith("--save="));
    case "tests": return ["discover", "run", "import"].includes(forwarded[0]);
    default: return false;
  }
}

export function validateOutputOptions({ command, output, format, forwarded }) {
  const { select, full } = output;
  const paging = output.offset !== undefined || output.limit !== undefined;
  const selection = select !== undefined || paging;
  if (command === "report" && (output.output || format === "text")) {
    throw new Error("report reads a saved JSON file and displays JSON; use --select to inspect a field");
  }
  if (full && (select !== undefined || paging || output.output)) {
    throw new Error("--full cannot be combined with --select, --offset, --limit or --output");
  }
  if (output.output && selection) {
    throw new Error("--output saves the complete JSON result; use report on the saved file to select a page");
  }
  for (const [key, min, max] of [["offset", 0, Number.MAX_SAFE_INTEGER], ["limit", 1, 50]]) {
    const value = output[key];
    if (value === undefined) continue;
    if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) {
      throw new Error(`--${key} must be an integer between ${min} and ${max}`);
    }
    output[key] = Number(value);
  }
  if (select !== undefined && (select !== "" && !select.startsWith("/") || /~(?:[^01]|$)/.test(select))) {
    throw new Error("Use a JSON Pointer such as --select /diagnostics/0 (escape ~ as ~0 and / as ~1)");
  }
  if (selection || output.output) {
    if (format === "text") throw new Error("--select, paging and --output require JSON output; omit --format text");
    if (command === "init" && !forwarded.includes("--proposal")) throw new Error("init produces JSON only with --proposal");
    if (selection && writesDuringCommand(command, forwarded)) {
      throw new Error("Selection and paging require a read-only operation. Use a dry run when available, or save with --output FILE and browse it with report");
    }
    return "json";
  }
  return format;
}
