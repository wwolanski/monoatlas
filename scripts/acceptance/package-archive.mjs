import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { resolvePackageManager } from "./package-manager.mjs";

const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));

// A release lane validates one pair. Standalone acceptance runs can still pack locally.
export function packageArchive(name, destination, candidate = process.env.MONOATLAS_CANDIDATE_DIR) {
  assert.ok(["analyzer", "cli"].includes(name));
  if (candidate) {
    const { artifacts } = readJson(path.join(candidate, "distribution.json"));
    const artifact = artifacts.find(item => item.name === name);
    assert.ok(artifact && path.basename(artifact.filename) === artifact.filename, `Invalid artifact for ${name}`);
    const filename = path.join(candidate, artifact.filename);
    const actual = createHash("sha256").update(fs.readFileSync(filename)).digest("hex");
    assert.equal(actual, artifact.sha256, `Candidate changed for ${name}`);
    const files = readJson(path.join(candidate, name + "-files.json"));
    return { filename, metadata: { ...artifact, files } };
  }
  const npm = resolvePackageManager("npm");
  const [metadata] = JSON.parse(execFileSync(npm.executable,
    [...npm.args, "pack", "--json", "--pack-destination", destination],
    { cwd: path.resolve(import.meta.dirname, "../../packages", name), encoding: "utf8", timeout: 240_000 }));
  return { filename: path.join(destination, metadata.filename), metadata };
}
