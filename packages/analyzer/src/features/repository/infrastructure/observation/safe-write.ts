import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

interface Write { path: string; contents: string | Buffer; expected?: string | Buffer | null }
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

function missing(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code === "ENOENT";
}

function targetParts(relativePath: string) {
  if (typeof relativePath !== "string" || relativePath.trim() === "") {
    throw new TypeError("Sync target must be a non-empty repository-relative path.");
  }
  const normalized = relativePath.trim().replaceAll("\\", "/");
  const parts = normalized.split("/");
  if (
    path.posix.isAbsolute(normalized) ||
    path.win32.isAbsolute(normalized) ||
    parts.some((part) => !part || part === "." || part === "..")
  ) {
    throw new TypeError(`Sync target must stay inside the repository: ${relativePath}`);
  }
  return parts;
}

function statOrMissing(target: string) {
  try {
    return fs.lstatSync(target);
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

function assertRealDirectory(root: string) {
  const absoluteRoot = path.resolve(root);
  const volumeRoot = path.parse(absoluteRoot).root;
  let current = volumeRoot;
  for (const part of absoluteRoot.slice(volumeRoot.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    const stat = statOrMissing(current);
    if (!stat) throw new Error(`Sync root does not exist: ${current}`);
    if (stat.isSymbolicLink()) throw new Error(`Sync root contains a symbolic link: ${current}`);
    if (!stat.isDirectory()) throw new Error(`Sync root ancestor is not a directory: ${current}`);
  }
}

export function inspectTarget(root: string, relativePath: string, { allowMissingParents = false } = {}): { target: string; stat: fs.Stats | null } {
  const parts = targetParts(relativePath);
  const absoluteRoot = path.resolve(root);
  assertRealDirectory(absoluteRoot);

  let current = absoluteRoot;
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    const stat = statOrMissing(current);
    if (!stat) {
      const isTarget = index === parts.length - 1;
      if (isTarget || allowMissingParents) return { target: current, stat: null };
      throw new Error(`Sync target parent directory does not exist: ${current}`);
    }
    if (stat.isSymbolicLink()) {
      throw new Error(`Sync target contains a symbolic link: ${current}`);
    }
    const isTarget = index === parts.length - 1;
    if (!isTarget && !stat.isDirectory()) {
      throw new Error(`Sync target ancestor is not a directory: ${current}`);
    }
    if (isTarget && !stat.isFile()) {
      throw new Error(`Sync target is not a regular file: ${current}`);
    }
    if (isTarget) return { target: current, stat };
  }
  throw new TypeError("Empty sync target.");
}

export function assertSafeWriteTargetsWith(useInspectTarget: typeof inspectTarget, root: string, relativePaths: readonly string[], options: {allowMissingParents?: boolean} = {}): void {
  if (!Array.isArray(relativePaths)) {
    throw new TypeError("Sync targets must be an array of repository-relative paths.");
  }
  const seen = new Set<string>();
  for (const relativePath of relativePaths as readonly string[]) {
    const normalized = targetParts(relativePath).join("/");
    if (seen.has(normalized)) throw new TypeError(`Duplicate sync target: ${normalized}`);
    seen.add(normalized);
    useInspectTarget(root, relativePath, options);
  }
}

const assertSafeWriteTargets = assertSafeWriteTargetsWith.bind(undefined, inspectTarget);

function temporarySibling(target: string, role: string) {
  return path.join(
    path.dirname(target),
    `.${path.basename(target)}.monoatlas-${process.pid}-${randomUUID()}.${role}`,
  );
}

export function writeExclusiveFile(target: string, contents: string | Buffer, mode: number | null, timestamps: {atime: number; mtime: number} | null = null): void {
  const creationMode = mode === null ? 0o666 : (mode | 0o200);
  let descriptor = null;
  let created = false;
  try {
    descriptor = fs.openSync(target, "wx", creationMode);
    created = true;
    fs.writeFileSync(descriptor, contents);
    fs.fsyncSync(descriptor);
    if (mode !== null) fs.fchmodSync(descriptor, mode);
    fs.closeSync(descriptor);
    descriptor = null;
    if (timestamps) fs.utimesSync(target, timestamps.atime, timestamps.mtime);
  } catch (error) {
    if (descriptor !== null) {
      try {
        fs.closeSync(descriptor);
      } catch {
        // Keep the write error as the primary failure.
      }
    }
    if (created) {
      try {
        fs.unlinkSync(target);
      } catch (cleanupError) {
        if (error instanceof Error) error.message += ` (could not remove incomplete temporary file: ${message(cleanupError)})`;
      }
    }
    throw error;
  }
}

function readRegularFile(target: string) {
  const noFollow = fs.constants.O_NOFOLLOW ?? 0;
  const descriptor = fs.openSync(target, fs.constants.O_RDONLY | noFollow);
  try {
    if (!fs.fstatSync(descriptor).isFile()) {
      throw new Error(`Sync target is not a regular file: ${target}`);
    }
    return fs.readFileSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
}

function expectedMatches(actual: Buffer | null, expected: Write["expected"]) {
  if (expected === null) return actual === null;
  if (actual === null) return false;
  const expectedBytes = Buffer.isBuffer(expected) ? expected : Buffer.from(String(expected), "utf8");
  return actual.equals(expectedBytes);
}

function cleanup(paths: string[], { preserve = new Set<string | null>() } = {}) {
  const failures = [];
  for (const target of paths) {
    if (!target || preserve.has(target)) continue;
    try {
      fs.rmSync(target, { force: true });
    } catch (error) {
      failures.push(`${target}: ${message(error)}`);
    }
  }
  return failures;
}

/** Apply a preflighted group of file replacements with rollback on commit errors. */
export function writeFilesAtomicallyWith(useWriteExclusiveFile: typeof writeExclusiveFile, root: string, writes: readonly Write[]): void {
  if (!Array.isArray(writes)) throw new TypeError("Sync writes must be an array.");
  if (writes.length === 0) return;

  const targets = writes.map(({ path: relativePath }: Write) => relativePath);
  assertSafeWriteTargets(root, targets);

  const records = writes.map((write: Write) => {
    if (!write || typeof write !== "object" ||
        !(typeof write.contents === "string" || Buffer.isBuffer(write.contents))) {
      throw new TypeError("Each sync write must include a relative path and string or Buffer contents.");
    }
    const { target, stat } = inspectTarget(root, write.path);
    const originalContents = stat ? readRegularFile(target) : null;
    if (Object.hasOwn(write, "expected") && !expectedMatches(originalContents, write.expected)) {
      throw new Error(`Sync target changed while synchronization was being planned: ${write.path}`);
    }
    return {
      relativePath: write.path,
      target,
      contents: write.contents,
      existed: stat !== null,
      mode: stat ? stat.mode & 0o7777 : null,
      timestamps: stat ? { atime: stat.atimeMs / 1000, mtime: stat.mtimeMs / 1000 } : null,
      originalContents,
      stage: null as string | null,
      backup: null as string | null,
      committed: false,
    };
  });

  const temporaryPaths: string[] = [];
  try {
    for (const record of records) {
      record.stage = temporarySibling(record.target, "stage");
      useWriteExclusiveFile(record.stage, record.contents, record.mode);
      temporaryPaths.push(record.stage);
      if (record.existed) {
        record.backup = temporarySibling(record.target, "backup");
        useWriteExclusiveFile(
          record.backup,
          record.originalContents!,
          record.mode,
          record.timestamps,
        );
        temporaryPaths.push(record.backup);
      }
    }

    for (const record of records) {
      inspectTarget(root, record.relativePath);
      const currentContents = record.existed ? readRegularFile(record.target) : null;
      const expected = record.existed ? record.originalContents : null;
      if (!expectedMatches(currentContents, expected)) {
        throw new Error(`Sync target changed while synchronization was being committed: ${record.relativePath}`);
      }

      if (record.existed) {
        fs.renameSync(record.stage!, record.target);
      } else {
        fs.linkSync(record.stage!, record.target);
        record.committed = true;
        fs.unlinkSync(record.stage!);
      }
      record.stage = null;
      record.committed = true;
    }
  } catch (error) {
    const rollbackFailures = [];
    for (const record of [...records].reverse()) {
      if (!record.committed) continue;
      try {
        if (record.existed) fs.renameSync(record.backup!, record.target);
        else fs.unlinkSync(record.target);
        record.committed = false;
        record.backup = null;
      } catch (rollbackError) {
        rollbackFailures.push(`${record.relativePath}: ${message(rollbackError)}`);
      }
    }
    const preserve = new Set(rollbackFailures.length
      ? records.filter((record) => record.committed && record.backup).map((record) => record.backup)
      : []);
    const cleanupFailures = cleanup(temporaryPaths, { preserve });
    const details = [
      `Workspace sync failed; ${rollbackFailures.length ? "rollback was incomplete" : "all changes were rolled back"}: ${message(error)}`,
      ...rollbackFailures.map((failure) => `Rollback failed for ${failure}`),
      ...cleanupFailures.map((failure) => `Could not remove temporary file ${failure}`),
    ];
    throw new Error(details.join("\n"), { cause: error });
  }

  const cleanupFailures = cleanup(temporaryPaths);
  if (cleanupFailures.length) {
    throw new Error(`Workspace sync applied, but could not remove temporary files: ${cleanupFailures.join(", ")}`);
  }
}
