import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { verifyStateOwnership } from "./fixtures/state-ownership.mjs";
import { packageArchive } from "./package-archive.mjs";
import { resolvePackageManager } from "./package-manager.mjs";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-state-consumer-"));
const consumer = path.join(scratch, "consumer");
const write = (name, value) => {
  const file = path.join(consumer, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, value);
  return file;
};
try {
  fs.mkdirSync(consumer);
  write("package.json", JSON.stringify({ name: "state-consumer", version: "1.0.0", private: true, type: "module" }));
  const archive = packageArchive("analyzer", scratch);
  const npm = resolvePackageManager("npm");
  const installed = spawnSync(npm.executable, [...npm.args, "install", "--no-audit", "--no-fund", "--no-package-lock", "--no-save", archive.filename], {
    cwd: consumer, encoding: "utf8", timeout: 240_000, env: { ...process.env, CI: "1" },
  });
  if (installed.error) throw installed.error;
  assert.equal(installed.status, 0, `${installed.stdout}\n${installed.stderr}`);
  await verifyStateOwnership({ installer: consumer });
  console.log("PASS installed analyzer public ESLint config emits both state warnings and honors controls");
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
