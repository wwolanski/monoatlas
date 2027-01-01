import fs from "node:fs";
import path from "node:path";

import { CONFIG_FILE_NAME, isConfigFragmentPath } from "#src/features/configuration/domain/repository-config.js";
import type { MigrationWrite } from "#src/features/configuration/infrastructure/files/configuration-migration-transaction.types.js";

const scratch = ".monoatlas/.config-v4-migration";
const journalPath = `${scratch}/journal.json`;


type Identity = Pick<fs.Stats, "dev" | "ino">;
type MigrationStep = MigrationWrite & { mode: number; state: "pending" | "intent" | "done"; installed?: Identity };
interface MigrationJournal {
  readonly version: 1;
  readonly pid: number;
  status: "applying" | "complete";
  directories: { path: string; created: Identity }[];
  steps: MigrationStep[];
}

function info(root: string, file: string): fs.Stats | null {
  let cursor = root;
  const segments = file.split("/");
  for (const [index, segment] of segments.entries()) {
    if (!segment || segment === "." || segment === "..") throw new Error(`${file}: invalid migration path.`);
    cursor = path.join(cursor, segment);
    try {
      const stat = fs.lstatSync(cursor);
      if (stat.isSymbolicLink() || index < segments.length - 1 && !stat.isDirectory()) throw new Error(`${file}: migration requires real directories and files.`);
      if (index === segments.length - 1) return stat;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }
  return null;
}

export function migrationSource(root: string, file: string): string | null {
  const stat = info(root, file);
  if (!stat) return null;
  if (!stat.isFile()) throw new Error(`${file}: migration expected a regular file.`);
  const descriptor = fs.openSync(path.join(root, file), fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const actual = fs.fstatSync(descriptor);
    if (!actual.isFile() || actual.dev !== stat.dev || actual.ino !== stat.ino) throw new Error(`${file}: changed during migration observation.`);
    return fs.readFileSync(descriptor, "utf8");
  } finally { fs.closeSync(descriptor); }
}

const fileAllowed = (file: unknown) => file === CONFIG_FILE_NAME || isConfigFragmentPath(file);
const matchesIdentity = (stat: fs.Stats | null, identity: Identity | undefined) =>
  Boolean(identity && stat?.dev === identity.dev && stat.ino === identity.ino);

function save(root: string, journal: MigrationJournal) {
  const pending = path.join(root, scratch, "journal.next");
  fs.writeFileSync(pending, JSON.stringify(journal), { flag: "wx", mode: 0o600, flush: true });
  fs.renameSync(pending, path.join(root, journalPath));
}

function install(root: string, staged: string, destination: string, hadSource: boolean) {
  const absolute = path.join(root, destination);
  if (!hadSource) fs.linkSync(staged, absolute);
  else {
    const link = `${staged}.install`;
    fs.linkSync(staged, link);
    fs.renameSync(link, absolute);
  }
}

function cleanup(root: string) {
  // A journal directory is created exclusively and never contains repository inputs.
  fs.rmSync(path.join(root, scratch), { recursive: true, force: true });
}

function rollback(root: string, journal: MigrationJournal) {
  const pending = journal.steps.filter(({ state }) => state !== "pending").reverse();
  function needsRestore(step: MigrationStep) {
    const actual = migrationSource(root, step.path);
    if (actual === step.expected) return false;
    if (actual !== step.contents || (step.contents !== null && !matchesIdentity(info(root, step.path), step.installed))) {
      throw new Error(`${step.path}: changed after migration began. Preserve the later edit and retain ${journalPath} for review.`);
    }
    return true;
  }
  const restores = pending.filter(needsRestore);
  for (const step of restores) {
    if (!needsRestore(step)) continue;
    if (step.expected === null) fs.unlinkSync(path.join(root, step.path));
    else {
      const staged = path.join(root, scratch, `restore-${journal.steps.indexOf(step)}`);
      try {
        fs.writeFileSync(staged, step.expected, { flag: "wx", mode: step.mode, flush: true });
        fs.chmodSync(staged, step.mode);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST" ||
            migrationSource(root, path.relative(root, staged)) !== step.expected) throw error;
      }
      install(root, staged, step.path, step.contents !== null);
    }
  }
  for (const { path: directory, created } of [...journal.directories].reverse()) {
    const stat = info(root, directory);
    if (matchesIdentity(stat, created) && fs.readdirSync(path.join(root, directory)).length === 0) fs.rmdirSync(path.join(root, directory));
  }
}

export function assertNoPendingConfigurationMigration(root: string): void {
  if (info(root, scratch)) throw new Error("An earlier configuration migration needs recovery. Run matlas config migrate --to 4 --recover.");
}

export function recoverConfigurationMigration(root: string): "unchanged" | "rolled-back" | "complete" {
  if (!info(root, scratch)) return "unchanged";
  const source = migrationSource(root, journalPath);
  if (source === null) throw new Error(`The migration journal is missing in ${scratch}; inspect that directory before retrying.`);
  const journal = JSON.parse(source) as MigrationJournal;
  if (journal.version !== 1 || !["applying", "complete"].includes(journal.status) ||
      !Array.isArray(journal.steps) || !Array.isArray(journal.directories) ||
      journal.steps.some((step) => !fileAllowed(step.path) || !["pending", "intent", "done"].includes(step.state) ||
        (step.expected !== null && typeof step.expected !== "string") ||
        (step.contents !== null && typeof step.contents !== "string") ||
        !Number.isInteger(step.mode) || step.mode < 0 || step.mode > 0o777) ||
      journal.directories.some(({ path: directory }) => !isConfigFragmentPath(`${directory}/probe.yaml`))) {
    throw new Error(`Invalid migration journal ${journalPath}; preserve it for review.`);
  }
  if (journal.status === "applying") {
    if (!Number.isSafeInteger(journal.pid) || journal.pid <= 0) throw new Error("The migration journal has an invalid process owner.");
    let running = true;
    try { process.kill(journal.pid, 0); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") running = false;
      else throw error;
    }
    if (running) throw new Error(`Configuration migration is still owned by process ${journal.pid}.`);
    rollback(root, journal);
  }
  cleanup(root);
  return journal.status === "complete" ? "complete" : "rolled-back";
}

export function applyConfigurationMigration(root: string, writes: readonly MigrationWrite[],
  sources: ReadonlyMap<string, string>, verify: () => void): void {
  if (!writes.length) return;
  assertNoPendingConfigurationMigration(root);
  function verifyInputs() {
    for (const [file, expected] of sources) if (migrationSource(root, file) !== expected) {
      throw new Error(`${file}: configuration source changed since the preview.`);
    }
    for (const step of writes) if (migrationSource(root, step.path) !== step.expected) {
      throw new Error(`${step.path}: migration destination changed since the preview.`);
    }
  }
  verifyInputs();
  const mode = info(root, CONFIG_FILE_NAME)!.mode & 0o777;
  const journal: MigrationJournal = { version: 1, pid: process.pid, status: "applying", directories: [], steps: writes.map((step) => ({
    ...step, mode: (info(root, step.path)?.mode ?? mode) & 0o777, state: "pending",
  })) };
  fs.mkdirSync(path.join(root, scratch), { mode: 0o700 });
  try {
    save(root, journal);
    verifyInputs();
    for (const [index, step] of journal.steps.entries()) {
      if (migrationSource(root, step.path) !== step.expected) throw new Error(`${step.path}: migrated path changed before writing.`);
      if (step.contents !== null) {
        const segments = step.path.split("/").slice(0, -1);
        for (const [index] of segments.entries()) {
          const directory = segments.slice(0, index + 1).join("/");
          const stat = info(root, directory);
          if (stat?.isDirectory()) continue;
          if (stat) throw new Error(`${directory}: migration expected a directory.`);
          const absolute = path.join(root, directory);
          fs.mkdirSync(absolute);
          const created = fs.lstatSync(absolute);
          journal.directories.push({ path: directory, created: { dev: created.dev, ino: created.ino } });
          save(root, journal);
        }
        const staged = path.join(root, scratch, `after-${index}`);
        fs.writeFileSync(staged, step.contents, { flag: "wx", mode: step.mode, flush: true });
        fs.chmodSync(staged, step.mode);
        const installed = fs.statSync(staged);
        step.installed = { dev: installed.dev, ino: installed.ino };
        step.state = "intent";
        save(root, journal);
        if (migrationSource(root, step.path) !== step.expected) throw new Error(`${step.path}: changed while staging migration.`);
        install(root, staged, step.path, step.expected !== null);
      } else {
        step.state = "intent";
        save(root, journal);
        if (migrationSource(root, step.path) !== step.expected) throw new Error(`${step.path}: changed before migration removal.`);
        fs.unlinkSync(path.join(root, step.path));
      }
      step.state = "done";
      save(root, journal);
    }
    verify();
    journal.status = "complete";
    save(root, journal);
    cleanup(root);
  } catch (error) {
    try { rollback(root, journal); cleanup(root); }
    catch (conflict) {
      const failure = error instanceof Error ? error.message : String(error);
      const recovery = conflict instanceof Error ? conflict.message : String(conflict);
      throw new AggregateError([error, conflict], `${failure}\nRecovery blocked: ${recovery}`, { cause: conflict });
    }
    throw error;
  }
}
