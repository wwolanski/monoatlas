import fs from "node:fs";
import path from "node:path";
import { createSeedDesign, createSeedProject } from "#src/architecture/seed-project.js";

function ensureRealDirectoryAncestors(root) {
  const absolute = path.resolve(root);
  const parsed = path.parse(absolute);
  let current = parsed.root;
  for (const part of absolute.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    let stat;
    try { stat = fs.lstatSync(current); }
    catch (error) {
      if (error.code === "ENOENT") throw new Error(`Seed root does not exist: ${absolute}`);
      throw error;
    }
    if (stat.isSymbolicLink()) throw new Error(`Seed root contains a symbolic link: ${current}`);
    if (!stat.isDirectory()) throw new Error(`Seed root is not a directory: ${current}`);
  }
  return absolute;
}

function inspectTarget(root, relative) {
  let current = root;
  const parts = relative.split("/");
  for (let index = 0; index < parts.length; index += 1) {
    current = path.join(current, parts[index]);
    let stat;
    try { stat = fs.lstatSync(current); }
    catch (error) { if (error.code === "ENOENT") return null; throw error; }
    if (stat.isSymbolicLink()) throw new Error(`Seed target contains a symbolic link: ${current}`);
    if (index < parts.length - 1 && !stat.isDirectory()) throw new Error(`Seed parent conflicts with an existing file: ${current}`);
    if (index === parts.length - 1) return stat;
  }
  return null;
}

function planSeed(root, options) {
  const rootPath = ensureRealDirectoryAncestors(root);
  const hasDesign = Object.hasOwn(options, "design");
  if (hasDesign && Object.keys(options).some((key) => !["design", "dryRun"].includes(key))) {
    throw new TypeError("A seed design cannot be combined with architecture, path, feature or selection overrides.");
  }
  const design = hasDesign ? options.design : createSeedDesign({
    architecture: options.architecture, applications: options.applications, paths: options.paths, runtime: options.runtime,
    featureNames: options.featureNames === undefined ? [options.featureName ?? "example"] : options.featureNames, selection: options.selection,
  });
  const project = createSeedProject(design);
  const files = [], directories = [], unchanged = [], entries = [];
  const initialized = [".repoatlas/config.yaml", ".repoatlas/sync-state.json"].some((name) => inspectTarget(rootPath, name));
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
export function seedWorkspace(root = process.cwd(), options = {}) {
  const allowed = ["dryRun", "design", "architecture", "applications", "paths", "featureName", "featureNames", "selection", "runtime"];
  for (const key of Object.keys(options)) if (!allowed.includes(key)) throw new TypeError(`Unknown seed option "${key}".`);
  const plan = planSeed(root, options);
  const dryRun = options.dryRun ?? false;
  if (typeof dryRun !== "boolean") throw new TypeError("dryRun must be a boolean.");
  if (!dryRun) {
    const createdDirectories = [], createdFiles = [];
    try {
      for (const directory of plan.directories) {
        inspectTarget(plan.root, directory);
        fs.mkdirSync(path.join(plan.root, directory));
        createdDirectories.push(directory);
      }
      const entries = new Map(plan.project.entries.map((entry) => [entry.path, entry]));
      for (const file of plan.files) {
        inspectTarget(plan.root, file);
        fs.writeFileSync(path.join(plan.root, file), entries.get(file).content, { encoding: "utf8", flag: "wx" });
        createdFiles.push(file);
      }
    } catch (error) {
      for (const file of createdFiles.reverse()) fs.rmSync(path.join(plan.root, file), { force: true });
      for (const directory of createdDirectories.reverse()) fs.rmdirSync(path.join(plan.root, directory));
      throw error;
    }
  }
  return { apiVersion: "repoatlas.seed/v2", dryRun, root: plan.root,
    files: plan.files, directories: plan.directories, unchanged: plan.unchanged,
    architecture: plan.project.architecture, design: plan.project.design,
    entries: plan.entries, projection: plan.project.entries, fingerprint: plan.project.fingerprint };
}
