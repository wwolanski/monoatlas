import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { assertSafeWriteTargets } from "#src/features/repository/observations.js";

const lockDirectory = ".monoatlas/.change-execution.lock";
const lockStagePrefix = ".monoatlas/.change-execution-lock-stage-";
const ownerVersion = "monoatlas.change-execution-lock/v1";

type Owner = ReturnType<typeof ownerFor>;
type Identity = ReturnType<typeof identity>;
type HeldLock = Extract<ReturnType<typeof inspectLockDirectory>, { empty: false }>;

class ChangeExecutionLockError extends Error {
  readonly code: string;
  constructor(message: string) {
    super(message);
    this.name = "ChangeExecutionLockError";
    this.code = "change-in-progress";
  }
}

function processInfo(pid: number) {
  if (process.platform !== "linux") return null;
  try {
    const source = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    const end = source.lastIndexOf(")");
    if (end < 0) return null;
    // The first value after the command is field 3; start time is field 22.
    const fields = source.slice(end + 1).trim().split(/\s+/);
    return { state: fields[0], start: fields[19] ?? null };
  } catch {
    return null;
  }
}

function ownerFor(token: string) {
  return {
    apiVersion: ownerVersion,
    host: os.hostname(),
    pid: process.pid,
    processStart: processInfo(process.pid)?.start ?? null,
    token,
  };
}

function identity(stat: fs.Stats) {
  return { dev: stat.dev, ino: stat.ino };
}

function sameIdentity(left: Identity, right: Identity) {
  return left && right && left.dev === right.dev && left.ino === right.ino;
}

function ownerFilename(token: string) {
  return `owner-${token}.json`;
}

function readOwnerFile(absolute: string, expectedToken: string) {
  const before = fs.lstatSync(absolute);
  if (!before.isFile() || before.isSymbolicLink()) {
    throw new ChangeExecutionLockError("The MonoAtlas change lock owner is not a regular file. Preserve it for review.");
  }
  const noFollow = fs.constants.O_NOFOLLOW ?? 0;
  const descriptor = fs.openSync(absolute, fs.constants.O_RDONLY | noFollow);
  let source;
  let opened;
  try {
    opened = fs.fstatSync(descriptor);
    source = fs.readFileSync(descriptor, "utf8");
  } finally {
    fs.closeSync(descriptor);
  }
  const after = fs.lstatSync(absolute);
  if (!sameIdentity(before, opened) || !sameIdentity(opened, after)) {
    throw new ChangeExecutionLockError("The MonoAtlas change lock owner changed while it was being read. Retry after the active operation finishes.");
  }
  let owner: Owner;
  try {
    owner = JSON.parse(source) as Owner;
  } catch {
    throw new ChangeExecutionLockError("The MonoAtlas change lock owner is incomplete or invalid. Preserve it for review.");
  }
  if (owner.apiVersion !== ownerVersion || typeof owner.host !== "string" ||
      !Number.isSafeInteger(owner.pid) || owner.pid < 1 || typeof owner.token !== "string" ||
      owner.token !== expectedToken || !(owner.processStart === null || typeof owner.processStart === "string")) {
    throw new ChangeExecutionLockError("The MonoAtlas change lock has an unknown owner format. Preserve it for review.");
  }
  return { owner, identity: identity(opened) };
}

function inspectLockDirectory(root: string) {
  const absolute = path.join(root, lockDirectory);
  // This checks the repository ancestors and rejects a symlink at the lock path.
  assertSafeWriteTargets(root, [`.monoatlas/${path.basename(lockDirectory)}/owner-probe`], { allowMissingParents: true });
  let stat;
  try {
    stat = fs.lstatSync(absolute);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new ChangeExecutionLockError("The MonoAtlas change lock is not a real directory. Preserve it for review.");
  }
  const names = fs.readdirSync(absolute);
  const directoryIdentity = identity(stat);
  if (names.length === 0) return { directoryIdentity, empty: true as const };
  if (names.length !== 1) {
    throw new ChangeExecutionLockError("The MonoAtlas change lock contains unexpected entries. Preserve it for review.");
  }
  const match = names[0].match(/^owner-([a-f0-9-]{36})\.json$/);
  if (!match) throw new ChangeExecutionLockError("The MonoAtlas change lock contains an unknown owner file. Preserve it for review.");
  const ownerPath = path.join(absolute, names[0]);
  const owner = readOwnerFile(ownerPath, match[1]);
  const after = fs.lstatSync(absolute);
  if (!sameIdentity(after, directoryIdentity)) {
    throw new ChangeExecutionLockError("The MonoAtlas change lock changed while it was being inspected. Retry after the active operation finishes.");
  }
  return { ...owner, directoryIdentity, empty: false as const, ownerPath };
}

function ownerLiveness(owner: Owner) {
  if (owner.host !== os.hostname()) return "unknown";
  try {
    process.kill(owner.pid, 0);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return "dead";
    if ((error as NodeJS.ErrnoException).code !== "EPERM") return "unknown";
  }
  if (owner.processStart !== null) {
    const observed = processInfo(owner.pid);
    if (!observed) return "unknown";
    if (observed.state === "Z" || observed.state === "X") return "dead";
    if (observed.start !== owner.processStart) return "dead";
  }
  return "alive";
}

function createStagedLock(root: string, owner: Owner) {
  const stageRelative = `${lockStagePrefix}${owner.pid}-${owner.token}`;
  const stageAbsolute = path.join(root, stageRelative);
  const ownerPath = path.join(stageAbsolute, ownerFilename(owner.token));
  let stageCreated = false;
  let ownerCreated = false;
  try {
    fs.mkdirSync(stageAbsolute, { mode: 0o700 });
    stageCreated = true;
    const descriptor = fs.openSync(ownerPath, "wx", 0o600);
    ownerCreated = true;
    try {
      fs.writeFileSync(descriptor, `${JSON.stringify(owner)}\n`, "utf8");
      fs.fsyncSync(descriptor);
    } finally {
      fs.closeSync(descriptor);
    }
    return { stageAbsolute, ownerPath, stageRelative };
  } catch (error) {
    if (ownerCreated) {
      try { fs.unlinkSync(ownerPath); } catch { /* Preserve the original error. */ }
    }
    if (stageCreated) {
      try { fs.rmdirSync(stageAbsolute); } catch { /* Preserve the original error. */ }
    }
    throw error;
  }
}

function isDestinationCollision(error: unknown) {
  return error instanceof Error && "code" in error && typeof error.code === "string" && ["EEXIST", "ENOTEMPTY", "EISDIR"].includes(error.code);
}

function publishLock(root: string, owner: Owner) {
  const stage = createStagedLock(root, owner);
  try {
    fs.renameSync(stage.stageAbsolute, path.join(root, lockDirectory));
  } catch (error) {
    try { fs.rmSync(stage.stageAbsolute, { recursive: true }); } catch { /* The stage is uniquely owned by this invocation. */ }
    if (isDestinationCollision(error)) return null;
    throw error;
  }
  const published = inspectLockDirectory(root);
  if (!published || published.empty || published.owner.token !== owner.token) {
    throw new ChangeExecutionLockError("The MonoAtlas change lock changed during publication. Preserve the journal and inspect concurrent activity.");
  }
  return published;
}

function removeEmptyLockDirectory(root: string, observed: { directoryIdentity: Identity }) {
  const current = inspectLockDirectory(root);
  if (!current) return true;
  if (!current.empty || !sameIdentity(current.directoryIdentity, observed.directoryIdentity)) return false;
  try {
    fs.rmdirSync(path.join(root, lockDirectory));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return true;
    if ((error as NodeJS.ErrnoException).code === "ENOTEMPTY" || (error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  }
}

function reclaimDeadOwner(root: string, observed: HeldLock) {
  const current = inspectLockDirectory(root);
  if (!current || current.empty || current.owner.token !== observed.owner.token ||
      !sameIdentity(current.directoryIdentity, observed.directoryIdentity) ||
      !sameIdentity(current.identity, observed.identity)) return false;
  if (ownerLiveness(current.owner) !== "dead") return false;

  // Token-specific unlink cannot remove a newer owner's differently named file.
  try {
    fs.unlinkSync(current.ownerPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
  try {
    fs.rmdirSync(path.join(root, lockDirectory));
  } catch (error) {
    // A new nonempty lock directory may have been published after the old
    // owner file was removed. Keep it and let the next inspection decide.
    if ((error as NodeJS.ErrnoException).code !== "ENOTEMPTY" && (error as NodeJS.ErrnoException).code !== "EEXIST" && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return true;
}

function leaseFor(root: string, observed: HeldLock) {
  const assertOwned = () => {
    const current = inspectLockDirectory(root);
    if (!current || current.empty || current.owner.token !== observed.owner.token ||
        !sameIdentity(current.identity, observed.identity) ||
        !sameIdentity(current.directoryIdentity, observed.directoryIdentity)) {
      throw new ChangeExecutionLockError("This MonoAtlas change operation no longer owns the repository lock. Preserve the journal and inspect concurrent activity.");
    }
  };
  const release = () => {
    try {
      const current = inspectLockDirectory(root);
      if (!current || current.empty || current.owner.token !== observed.owner.token ||
          !sameIdentity(current.identity, observed.identity) ||
          !sameIdentity(current.directoryIdentity, observed.directoryIdentity)) return;
      fs.unlinkSync(current.ownerPath);
      try { fs.rmdirSync(path.join(root, lockDirectory)); } catch { /* An empty lock directory is safe and can be removed by the next owner. */ }
    } catch {
      // A lock changed outside this process is preserved for explicit review.
    }
  };
  return { assertOwned, release };
}

/** Serialize apply and recovery, including asynchronous verification. Dry-runs only inspect. */
export function acquireChangeExecutionLock(root: string, { dryRun = false } = {}): { assertOwned(): void; release(): void; } {
  if (typeof dryRun !== "boolean") throw new TypeError("dryRun must be a boolean.");
  assertSafeWriteTargets(root, [".monoatlas/config.yaml"]);
  if (dryRun) {
    const existing = inspectLockDirectory(root);
    if (existing && !existing.empty && ownerLiveness(existing.owner) !== "dead") {
      throw new ChangeExecutionLockError("Another MonoAtlas change operation is active or its owner cannot be confirmed. Retry after it finishes.");
    }
    return { assertOwned() {}, release() {} };
  }

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const owner = ownerFor(randomUUID());
    const published = publishLock(root, owner);
    if (published) return leaseFor(root, published);

    const existing = inspectLockDirectory(root);
    if (!existing) continue;
    if (existing.empty) {
      if (removeEmptyLockDirectory(root, existing)) continue;
      continue;
    }
    if (ownerLiveness(existing.owner) !== "dead") {
      throw new ChangeExecutionLockError("Another MonoAtlas change operation is active or its owner cannot be confirmed. Retry after it finishes.");
    }
    if (!reclaimDeadOwner(root, existing)) continue;
  }
  throw new ChangeExecutionLockError("Could not acquire the MonoAtlas change lock after stale-owner recovery. Retry the operation.");
}
