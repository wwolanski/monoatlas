import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { assertIsolatedTemporaryRoot } from "../isolated-scratch.mjs";
import { packageArchive } from "../package-archive.mjs";
import { resolvePackageManager } from "../package-manager.mjs";

const npm = resolvePackageManager("npm");

/** Run consumers with the same Node installation as the acceptance process. */
export function runNode(args, cwd, accepted = [0], includeStderr = false) {
  const result = spawnSync(process.execPath, args, {
    cwd, encoding: "utf8", timeout: 600_000, maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, CI: "1", NO_COLOR: "1",
      MONOATLAS_TEST_WORKERS: process.env.MONOATLAS_TEST_WORKERS ?? "2",
      npm_config_audit: "false", npm_config_fund: "false",
      ...(process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1" ? { npm_config_offline: "true" } : {}) },
  });
  if (result.error) throw result.error;
  assert.ok(accepted.includes(result.status), `node ${args.join(" ")} exited ${result.status}\n${result.stdout}\n${result.stderr}`);
  return includeStderr ? result.stdout + result.stderr : result.stdout;
}

export function runNpm(args, cwd) {
  return runNode([...npm.args, ...args], cwd);
}

/** Pack once, then use the identical analyzer and CLI in each isolated consumer. */
export function installedSeedFixture(name) {
  const scratch = fs.mkdtempSync(path.join(assertIsolatedTemporaryRoot(), `monoatlas-${name}-`));
  let archives;
  function install(cwd) {
    archives ??= ["analyzer", "cli"].map((id) => packageArchive(id, scratch).filename);
    runNpm(["install", "--no-package-lock", "--no-save", ...archives], cwd);
  }
  return { scratch, install };
}
