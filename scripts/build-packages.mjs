import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { acquireBuildLock } from "./build-lock.mjs";
import { emit, inventory, validator } from "./build-output.mjs";

const root = resolve(import.meta.dirname, "..");
const packages = ["analyzer", "cli"].map((name) => join(root, "packages", name));
const cache = join(root, "node_modules", ".cache", "monoatlas");
const stamp = join(cache, "packages.json");
const lock = join(cache, "building");
const generator = join(root, "packages/analyzer/scripts/generate-run-events.mjs");

function digest(files) {
  const hash = createHash("sha256");
  for (const file of files) {
    const bytes = readFileSync(file);
    hash.update(JSON.stringify([file, bytes.length])).update(bytes);
  }
  return hash.digest("hex");
}

function tree(dir) {
  return inventory(dir).map((file) => join(dir, file));
}

function inputs() {
  return digest([import.meta.filename, join(import.meta.dirname, "build-output.mjs"),
    join(import.meta.dirname, "build-lock.mjs"), generator,
    ...["package-lock.json", "package.json", "node_modules/typescript/package.json",
      "packages/analyzer/config.example.yaml", "packages/cli/bin/matlas.js"].map((file) => join(root, file)),
    ...packages.flatMap((dir) => [join(dir, "package.json"), join(dir, "tsconfig.json"),
      join(dir, "tsconfig.build.json"), ...tree(join(dir, "src"))])]);
}

function distribution() {
  return digest(packages.flatMap((dir) => tree(join(dir, "dist"))));
}

function replace(stages) {
  const installed = [];
  try {
    for (const { dir, stage } of stages) {
      const dist = join(dir, "dist");
      const backup = stage + "-previous";
      if (existsSync(dist)) renameSync(dist, backup);
      installed.push({ dist, backup });
      renameSync(stage, dist);
    }
  } catch (error) {
    for (const { dist, backup } of installed.reverse()) {
      rmSync(dist, { recursive: true, force: true });
      if (existsSync(backup)) renameSync(backup, dist);
    }
    throw error;
  }
  for (const { backup } of installed) rmSync(backup, { recursive: true, force: true });
}

function build(attempt) {
  const before = inputs();
  if (existsSync(stamp) && packages.every((dir) => existsSync(join(dir, "dist")))) {
    const receipt = JSON.parse(readFileSync(stamp, "utf8"));
    if (before === receipt.inputs && receipt.distribution === distribution()) return;
  }
  const stages = packages.map((dir) => ({ dir, stage: mkdtempSync(join(dir, ".build-")) }));
  try {
    const [analyzer, cli] = stages;
    const aliases = emit(analyzer.dir, analyzer.stage, {}, () => {
      execFileSync(process.execPath, [generator, join(analyzer.stage, validator)], { cwd: root, stdio: "inherit" });
    });
    emit(cli.dir, cli.stage, { ...aliases, "#src/*": [join(analyzer.stage, "*")] });
    if (before !== inputs()) {
      if (attempt === 0) return false;
      throw new Error("Package inputs changed during compilation. Run the build again.");
    }
    replace(stages);
    writeFileSync(stamp, JSON.stringify({ inputs: before, distribution: distribution() }));
  } finally {
    for (const { stage } of stages) rmSync(stage, { recursive: true, force: true });
  }
}

// Concurrent npm pack and test runs share the same validated pair.
mkdirSync(cache, { recursive: true });
const release = await acquireBuildLock(lock);
try {
  if (build(0) === false) build(1);
} finally {
  release();
}
