import fs from "node:fs";
import path from "node:path";

export function runReportCommand({ root, forwarded, full, write }) {
  if (forwarded.length !== 1) throw new Error("Usage: repoatlas report <file> [--select POINTER] [--offset N] [--limit N]");
  const filename = path.resolve(root, forwarded[0]);
  let raw;
  let source;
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
    throw new Error(`Unable to read JSON report "${filename}": ${error.message}`, { cause: error });
  }
  if (full) write(raw);
  else write.json(source);
  return { ok: true, command: "report", errors: [], diagnostics: [] };
}
