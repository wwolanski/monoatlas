import fs from "node:fs";
import path from "node:path";

import type { SeedDesignOptions } from "#src/features/architecture/index.js";

type Identity = Pick<fs.Stats, "dev" | "ino">;
type CreatedDirectory = { path: string; identity: Identity };
type CreatedFile = CreatedDirectory & { contents: Buffer };
interface Entry { readonly path: string; readonly kind: string; readonly content?: string }
interface SeedProjection<Design> {
  readonly design: Design;
  readonly architecture: object;
  readonly entries: readonly Entry[];
  readonly fingerprint: string;
}
export type SeedWorkspaceOptions<Design> = SeedDesignOptions & {
  design?: Design;
  featureName?: string;
  dryRun?: boolean;
};
export interface SeedResult<Design, Project extends SeedProjection<Design>> {
  apiVersion: "monoatlas.seed/v2";
  dryRun: boolean;
  root: string;
  files: string[];
  directories: string[];
  unchanged: string[];
  architecture: Project["architecture"];
  design: Project["design"];
  entries: Project["entries"][number][];
  projection: Project["entries"];
  fingerprint: string;
}
interface Operations<Design, Project> {
  createSeedDesign(this: void, options: SeedDesignOptions): Design;
  createSeedProject(this: void, design: Design): Project;
}

const noFollow = fs.constants.O_NOFOLLOW ?? 0;

function identity(stat: fs.Stats): Identity {
  return { dev: stat.dev, ino: stat.ino };
}

function sameIdentity(left: Identity, right: Identity) {
  return left?.dev === right?.dev && left?.ino === right?.ino;
}

function ensureRealDirectoryAncestors(root: string) {
  const absolute = path.resolve(root);
  const parsed = path.parse(absolute);
  let current = parsed.root;
  for (const part of absolute.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    let stat;
    try { stat = fs.lstatSync(current); }
    catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") throw new Error(`Seed root does not exist: ${absolute}`);
      throw error;
    }
    if (stat.isSymbolicLink()) throw new Error(`Seed root contains a symbolic link: ${current}`);
    if (!stat.isDirectory()) throw new Error(`Seed root is not a directory: ${current}`);
  }
  return absolute;
}

function inspectTarget(root: string, relative: string) {
  let current = root;
  const parts = relative.split("/");
  for (let index = 0; index < parts.length; index += 1) {
    current = path.join(current, parts[index]);
    let stat;
    try { stat = fs.lstatSync(current); }
    catch (error) { if (error instanceof Error && "code" in error && error.code === "ENOENT") return null; throw error; }
    if (stat.isSymbolicLink()) throw new Error(`Seed target contains a symbolic link: ${current}`);
    if (index < parts.length - 1 && !stat.isDirectory()) throw new Error(`Seed parent conflicts with an existing file: ${current}`);
    if (index === parts.length - 1) return stat;
  }
  return null;
}

function createSeedDirectory(root: string, relative: string, createdDirectories: CreatedDirectory[]) {
  ensureRealDirectoryAncestors(root);
  if (inspectTarget(root, relative)) throw new Error(`Seed target changed before creating directory: ${relative}.`);
  fs.mkdirSync(path.join(root, relative));
  ensureRealDirectoryAncestors(root);
  const stat = inspectTarget(root, relative);
  if (!stat?.isDirectory()) throw new Error(`Seed directory changed while being created: ${relative}.`);
  createdDirectories.push({ path: relative, identity: identity(stat) });
}

function writeSeedFile(root: string, entry: Entry, createdFiles: CreatedFile[]) {
  if (typeof entry.content !== "string") throw new TypeError(`Seed file has no text content: ${entry.path}.`);
  ensureRealDirectoryAncestors(root);
  if (inspectTarget(root, entry.path)) throw new Error(`Seed target changed before creating file: ${entry.path}.`);

  const target = path.join(root, entry.path);
  const descriptor = fs.openSync(target, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | noFollow, 0o666);
  let failure = null;
  try {
    const stat = fs.fstatSync(descriptor);
    if (!stat.isFile()) throw new Error(`Seed target is not a regular file: ${entry.path}.`);
    const owned: CreatedFile = { path: entry.path, identity: identity(stat), contents: Buffer.alloc(0) };
    // Record exclusive creation before writing, so a partial write can be cleaned
    // up only while the same inode still contains exactly the bytes we wrote.
    createdFiles.push(owned);
    const contents = Buffer.from(entry.content, "utf8");
    let offset = 0;
    while (offset < contents.length) {
      const written = fs.writeSync(descriptor, contents, offset, contents.length - offset, offset);
      if (written <= 0) throw new Error(`Seed write made no progress: ${entry.path}.`);
      offset += written;
      owned.contents = contents.subarray(0, offset);
    }
  } catch (error) {
    failure = error;
  }
  try {
    fs.closeSync(descriptor);
  } catch (error) {
    failure ??= error;
  }
  if (failure) throw failure instanceof Error ? failure : new Error("Seed file write failed.", { cause: failure });
}

function contentsMatch(descriptor: number, owned: CreatedFile) {
  const before = fs.fstatSync(descriptor);
  if (!before.isFile() || !sameIdentity(identity(before), owned.identity) || before.size !== owned.contents.length) return false;
  const contents = Buffer.alloc(before.size);
  let offset = 0;
  while (offset < contents.length) {
    const read = fs.readSync(descriptor, contents, offset, contents.length - offset, offset);
    if (read <= 0) return false;
    offset += read;
  }
  const after = fs.fstatSync(descriptor);
  return after.size === owned.contents.length && sameIdentity(identity(after), owned.identity) && contents.equals(owned.contents);
}

function removeCreatedFile(root: string, owned: CreatedFile) {
  let descriptor;
  try {
    ensureRealDirectoryAncestors(root);
    const current = inspectTarget(root, owned.path);
    if (!current?.isFile() || !sameIdentity(identity(current), owned.identity)) return;
    descriptor = fs.openSync(path.join(root, owned.path), fs.constants.O_RDONLY | noFollow);
    if (!contentsMatch(descriptor, owned)) return;

    // Recheck the path chain and bytes just before unlinking. If a user replaced
    // the file or any ancestor, leave it and let the original error propagate.
    ensureRealDirectoryAncestors(root);
    const latest = inspectTarget(root, owned.path);
    if (!latest?.isFile() || !sameIdentity(identity(latest), owned.identity) || !contentsMatch(descriptor, owned)) return;
    fs.unlinkSync(path.join(root, owned.path));
  } catch {
    // Rollback is best-effort. A conflict or inaccessible path must not mask the
    // write error that caused rollback, and unknown work is always preserved.
  } finally {
    if (descriptor !== undefined) {
      try { fs.closeSync(descriptor); } catch { /* Preserve the original failure. */ }
    }
  }
}

function removeCreatedDirectory(root: string, owned: CreatedDirectory) {
  try {
    ensureRealDirectoryAncestors(root);
    const current = inspectTarget(root, owned.path);
    if (!current?.isDirectory() || !sameIdentity(identity(current), owned.identity)) return;
    ensureRealDirectoryAncestors(root);
    const latest = inspectTarget(root, owned.path);
    if (!latest?.isDirectory() || !sameIdentity(identity(latest), owned.identity)) return;
    fs.rmdirSync(path.join(root, owned.path));
  } catch {
    // Nonempty or replaced directories may contain user work; leave them in place.
  }
}

function planSeed<Design, Project extends SeedProjection<Design>>(
  root: string,
  options: SeedWorkspaceOptions<Design>,
  { createSeedDesign, createSeedProject }: Operations<Design, Project>,
) {
  const rootPath = ensureRealDirectoryAncestors(root);
  const hasDesign = Object.hasOwn(options, "design");
  if (hasDesign && Object.keys(options).some((key) => !["design", "dryRun"].includes(key))) {
    throw new TypeError("A seed design cannot be combined with architecture, path, feature or selection overrides.");
  }
  const design = hasDesign ? options.design! : createSeedDesign({
    architecture: options.architecture, applications: options.applications, paths: options.paths, runtime: options.runtime,
    featureNames: options.featureNames === undefined ? [options.featureName ?? "example"] : options.featureNames, selection: options.selection,
  });
  const project = createSeedProject(design);
  const files: string[] = [], directories: string[] = [], unchanged: string[] = [];
  const entries: Project["entries"][number][] = [];
  const initialized = [".monoatlas/config.yaml", ".monoatlas/sync-state.json"].some((name) => inspectTarget(rootPath, name));
  for (const entry of project.entries) {
    const state = inspectTarget(rootPath, entry.path);
    if (entry.kind === "directory") {
      if (state && !state.isDirectory()) throw new Error(`Seed directory conflicts with an existing file: ${entry.path}`);
      if (!state) { directories.push(entry.path); entries.push(entry); }
    } else {
      if (state && !state.isFile()) throw new Error(`Seed file conflicts with an existing directory or special file: ${entry.path}`);
      if (state) {
        if (fs.readFileSync(path.join(rootPath, entry.path), "utf8") !== entry.content) {
          throw new Error(`Seed file already exists with different content: ${entry.path}. Preserve the file and use an explicit change plan for an existing repository.`);
        }
        unchanged.push(entry.path);
      } else { files.push(entry.path); entries.push(entry); }
    }
  }
  if (initialized && (files.length || directories.length)) {
    throw new Error("Seed cannot add or restore files in an initialized repository. Review an explicit change plan instead; existing files have been preserved.");
  }
  return { root: rootPath, project, files, directories, unchanged, entries };
}

/** Write exactly the browser-safe project after checking every target. */
export function seedWorkspace<Design, Project extends SeedProjection<Design>>(
  root: string,
  options: SeedWorkspaceOptions<Design>,
  operations: Operations<Design, Project>,
): SeedResult<Design, Project> {
  const allowed = ["dryRun", "design", "architecture", "applications", "paths", "featureName", "featureNames", "selection", "runtime"];
  for (const key of Object.keys(options)) if (!allowed.includes(key)) throw new TypeError(`Unknown seed option "${key}".`);
  const plan = planSeed(root, options, operations);
  const dryRun = options.dryRun ?? false;
  if (typeof dryRun !== "boolean") throw new TypeError("dryRun must be a boolean.");
  if (!dryRun) {
    const createdDirectories: CreatedDirectory[] = [];
    const createdFiles: CreatedFile[] = [];
    try {
      for (const directory of plan.directories) {
        createSeedDirectory(plan.root, directory, createdDirectories);
      }
      const entries = new Map(plan.project.entries.map((entry) => [entry.path, entry]));
      for (const file of plan.files) {
        writeSeedFile(plan.root, entries.get(file)!, createdFiles);
      }
    } catch (error) {
      for (const file of createdFiles.reverse()) removeCreatedFile(plan.root, file);
      for (const directory of createdDirectories.reverse()) removeCreatedDirectory(plan.root, directory);
      throw error;
    }
  }
  return { apiVersion: "monoatlas.seed/v2" as const, dryRun, root: plan.root,
    files: plan.files, directories: plan.directories, unchanged: plan.unchanged,
    architecture: plan.project.architecture, design: plan.project.design,
    entries: plan.entries, projection: plan.project.entries, fingerprint: plan.project.fingerprint };
}
