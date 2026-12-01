import fs from "node:fs";
import path from "node:path";

const MAX_FIX_PASSES = 10;

function sourceSnapshots(files) {
  const snapshots = new Map();
  for (const file of files) {
    try { snapshots.set(file, fs.readFileSync(file, "utf8")); }
    catch { /* The parser reports errors for unreadable files. */ }
  }
  return snapshots;
}

function applyFileEdits(source, edits) {
  const bom = source.startsWith("\uFEFF");
  const text = bom ? source.slice(1) : source;
  let output = bom ? "\uFEFF" : "";
  let cursor = -Infinity;
  for (const { range: [start, end], text: replacement } of edits) {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < -1 ||
        start > end || end > text.length || typeof replacement !== "string") {
      throw new TypeError("Lint returned an invalid automatic fix range.");
    }
    if (cursor >= start) continue;
    if (start < 0 && end >= 0 || start === 0 && replacement.startsWith("\uFEFF")) output = "";
    output += text.slice(Math.max(0, cursor), Math.max(0, start)) + replacement;
    cursor = end;
  }
  return output + text.slice(Math.max(0, cursor));
}

function writeEdits(results, snapshots) {
  const pending = new Map();
  for (const { filePath, messages, suppressedMessages } of results) {
    if (suppressedMessages?.length || messages.some(({ fatal }) => fatal)) continue;
    const edits = messages.flatMap(({ fix }) => fix ? [fix] : [])
      .sort((left, right) => left.range[0] - right.range[0] || left.range[1] - right.range[1]);
    if (!edits.length) continue;
    const file = path.resolve(filePath);
    const source = snapshots.get(file);
    if (source === undefined || source !== fs.readFileSync(file, "utf8")) {
      throw new Error(`Source changed during lint autofix: ${file}`);
    }
    const updated = applyFileEdits(source, edits);
    if (updated !== source) pending.set(file, { source, updated });
  }
  for (const [file, { source, updated }] of pending) {
    if (source !== fs.readFileSync(file, "utf8")) {
      throw new Error(`Source changed during lint autofix: ${file}`);
    }
    fs.writeFileSync(file, updated);
  }
  return pending.size > 0;
}

/** Apply only automatic fixes reported by the selected rule executors. */
export async function applyLintFixes({ files, lint, signal }) {
  for (let pass = 0; pass < MAX_FIX_PASSES; pass += 1) {
    signal?.throwIfAborted();
    const snapshots = sourceSnapshots(files);
    const result = await lint();
    signal?.throwIfAborted();
    if (result.errors.length) return result;
    if (!writeEdits(result.results, snapshots)) return result;
  }
  return lint();
}
