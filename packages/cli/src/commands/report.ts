import fs from "node:fs";
import path from "node:path";

import type { CliResult } from "#cli/cli-contract.types.js";

export function runReportCommand({ root, forwarded, full, write }: { root: string; forwarded: string[]; full?: boolean; write: ((message: string) => void) & { json(value: unknown): void } }): CliResult {
  if (forwarded.length !== 1) throw new Error("Usage: matlas report <file> [--select POINTER] [--offset N] [--limit N]");
  const filename = path.resolve(root, forwarded[0]);
  let raw;
  let source: unknown;
  try {
    if (!fs.statSync(filename).isFile()) throw new Error("Expected a regular file.");
    const fd = fs.openSync(filename, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    try {
      if (!fs.fstatSync(fd).isFile()) throw new Error("Expected a regular file.");
      raw = fs.readFileSync(fd, "utf8");
    } finally {
      fs.closeSync(fd);
    }
    source = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Unable to read JSON report "${filename}": ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  if (full) write(raw);
  else write.json(source);
  return { ok: true, command: "report", errors: [], diagnostics: [] };
}
