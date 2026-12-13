import { commandCatalog } from "#cli/command-catalog.js";

export interface OutputOptions {
  select?: string;
  full?: boolean;
  offset?: number;
  limit?: number;
  output?: string;
}

export type RawOutput = Omit<OutputOptions, "offset" | "limit"> & { offset?: string; limit?: string };

function conditionMatches(condition: { flag: string; present: boolean }, forwarded: string[]) {
  const present = forwarded.some((argument) => argument === condition.flag || argument.startsWith(`${condition.flag}=`));
  return present === condition.present;
}

export function writesDuringCommand(command: string, forwarded: string[]): boolean {
  const mutation = commandCatalog[command]?.mutation;
  if (!mutation || mutation.effect === "read") return false;
  if (mutation.effect === "operation") {
    const operation = mutation.operations[forwarded[0]];
    return operation?.effect === "write" || operation?.effect === "execute";
  }
  if (mutation.effect === "write" || mutation.effect === "execute") return true;
  return mutation.writeWhen.every((condition) => conditionMatches(condition, forwarded));
}

export function validateOutputOptions({ command, output, format, forwarded }: {
  command: string;
  output: RawOutput;
  format?: "text" | "json";
  forwarded: string[];
}): { format?: "text" | "json"; output: OutputOptions } {
  const { offset, limit, ...rest } = output;
  const normalized: OutputOptions = rest;
  const { select, full } = output;
  const paging = offset !== undefined || limit !== undefined;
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
  for (const [key, min, max] of [["offset", 0, Number.MAX_SAFE_INTEGER], ["limit", 1, 50]] as const) {
    const value = output[key];
    if (value === undefined) continue;
    if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) {
      throw new Error(`--${key} must be an integer between ${min} and ${max}`);
    }
    normalized[key] = Number(value);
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
    format = "json";
  }
  return { format, output: normalized };
}
