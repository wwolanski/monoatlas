import { randomUUID } from "node:crypto";
import fs, { closeSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, realpathSync, renameSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { createRunSequence, parseRunEvent, parseRunFinal } from "@monoatlas/analyzer/run-events";

import type { RunEvent, RunFinal } from "@monoatlas/analyzer/run-events";

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const FINAL_RESERVE_BYTES = 32 * 1024;
const MAX_LINE_BYTES = 32 * 1024;
const MAX_CLOSED_FILES = 10;
const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[4][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type Writer = { runId: string; onRunEvent(event: RunEvent): void; onRunFinal(final: RunFinal): void; close(): void };
type TraceFile = { path: string; mtimeMs: number };

function inside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

function privateDirectory(repositoryRoot: string): string | undefined {
  const root = resolve(repositoryRoot);
  const destination = resolve(process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "monoatlas", "run-traces");
  if (inside(root, destination) || inside(destination, root)) return undefined;
  try {
    let cursor = destination;
    const parents: string[] = [];
    while (cursor !== dirname(cursor)) { parents.push(cursor); cursor = dirname(cursor); }
    for (const parent of parents.reverse()) {
      try { if (lstatSync(parent).isSymbolicLink()) return undefined; }
      catch { /* Missing parents are created below. */ }
    }
    mkdirSync(destination, { recursive: true, mode: 0o700 });
    const info = lstatSync(destination);
    if (!info.isDirectory() || info.isSymbolicLink()) return undefined;
    if (process.platform !== "win32" && (info.mode & 0o077) !== 0) return undefined;
    const canonical = realpathSync(destination);
    if (inside(realpathSync(root), canonical)) return undefined;
    return canonical;
  } catch { return undefined; }
}

function listFiles(directory: string): TraceFile[] {
  try {
    return readdirSync(directory).filter((name) => ID_PATTERN.test(name.slice(0, -6)) && name.endsWith(".jsonl"))
      .map((name) => {
        const path = join(directory, name);
        const info = lstatSync(path);
        return info.isFile() && !info.isSymbolicLink() ? { path, mtimeMs: info.mtimeMs } : undefined;
      }).filter((entry): entry is TraceFile => entry !== undefined).sort((a, b) => a.mtimeMs - b.mtimeMs);
  } catch { return []; }
}

function prune(directory: string): void {
  const files = listFiles(directory);
  for (const entry of files.slice(0, Math.max(0, files.length - MAX_CLOSED_FILES))) {
    try { unlinkSync(entry.path); } catch { /* A prune failure cannot affect analysis. */ }
  }
}

/** Opens an opt-in standalone trace writer. Every failure degrades to no trace. */
export function openRunTrace(repositoryRoot: string): Writer | undefined {
  const directory = privateDirectory(repositoryRoot);
  if (!directory) return undefined;
  prune(directory);
  const runId = randomUUID();
  const filename = join(directory, `${runId}.active`);
  const closedFilename = join(directory, `${runId}.jsonl`);
  let fd: number;
  try { fd = openSync(filename, "wx", 0o600); }
  catch { return undefined; }
  try {
    const metadata = fstatSync(fd);
    if (!metadata.isFile() || (process.platform !== "win32" && (metadata.mode & 0o077) !== 0)) {
      closeSync(fd);
      unlinkSync(filename);
      return undefined;
    }
  } catch {
    try { closeSync(fd); unlinkSync(filename); } catch { /* best effort */ }
    return undefined;
  }
  const sequence = createRunSequence(runId, 2000);
  let bytes = 0;
  let closed = false;
  let lastWritten = 0;
  let lastSeen = 0;

  // Persist only parser projections. A second field allowlist could accidentally
  // discard mandatory evidence references or change the accepted verdict.
  function append(value: object, limit: number): boolean {
    const line = JSON.stringify(value) + "\n";
    const size = Buffer.byteLength(line);
    if (size > MAX_LINE_BYTES || bytes + size > limit) return false;
    if (fs.writeSync(fd, line, undefined, "utf8") !== size) throw new Error("Partial trace write");
    bytes += size;
    return true;
  }
  function recordGap(last: number, limit: number) {
    if (last <= lastWritten) return true;
    const marker = { apiVersion: "monoatlas.run-ipc/v1", runId, type: "LOSS", first: lastWritten + 1, last };
    if (!append(marker, limit)) return false;
    lastWritten = last;
    return true;
  }
  const seal = () => {
    if (closed) return;
    closed = true;
    try {
      closeSync(fd);
      renameSync(filename, closedFilename);
      prune(directory);
    } catch { /* A truncated trace cannot affect the run. */ }
  };
  return {
    runId,
    onRunEvent(event) {
      if (closed) return;
      const parsed = parseRunEvent(event);
      if (!parsed.ok || !sequence.accept(parsed.value)) return;
      lastSeen = parsed.value.seq;
      try {
        const limit = MAX_FILE_BYTES - FINAL_RESERVE_BYTES;
        if (recordGap(lastSeen - 1, limit) && append(parsed.value, limit)) lastWritten = lastSeen;
      } catch { seal(); }
    },
    onRunFinal(final) {
      if (closed) return;
      const parsed = parseRunFinal(final);
      if (!parsed.ok || !sequence.finish(parsed.value)) return;
      try {
        recordGap(parsed.value.seq, MAX_FILE_BYTES);
        append(parsed.value, MAX_FILE_BYTES);
      } catch { /* Preserve any complete lines. */ }
      finally { seal(); }
    },
    close() {
      if (closed) return;
      try { recordGap(lastSeen, MAX_FILE_BYTES); }
      catch { /* Preserve any complete lines. */ }
      finally { seal(); }
    },
  };
}

/** Deletes one closed trace only when the ID is a generated UUID. */
export function deleteClosedRunTrace(runId: string, repositoryRoot: string): boolean {
  if (!ID_PATTERN.test(runId)) return false;
  const directory = privateDirectory(repositoryRoot);
  if (!directory) return false;
  const filename = join(directory, `${runId}.jsonl`);
  try {
    const info = lstatSync(filename);
    if (!info.isFile() || info.isSymbolicLink()) return false;
    unlinkSync(filename);
    return true;
  } catch { return false; }
}

/** Purges closed trace history; active and malformed files are left untouched. */
export function purgeClosedRunTraces(repositoryRoot: string): number {
  const directory = privateDirectory(repositoryRoot);
  if (!directory) return 0;
  let removed = 0;
  for (const file of listFiles(directory)) {
    try {
      unlinkSync(file.path);
      removed += 1;
    } catch { /* Leave unreadable files alone. */ }
  }
  return removed;
}
