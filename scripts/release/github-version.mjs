import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const stableTag = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function releaseVersion(tags, currentTags, bump = "patch") {
  if (!["patch", "minor", "major"].includes(bump)) throw new Error("Invalid release increment");
  const current = currentTags.find(tag => stableTag.test(tag));
  if (current) return current.slice(1);
  const latest = tags.find(tag => stableTag.test(tag));
  if (!latest) return "0.2.0";
  const [, major, minor, patch] = stableTag.exec(latest);
  if (bump === "major") return `${BigInt(major) + 1n}.0.0`;
  if (bump === "minor") return `${major}.${BigInt(minor) + 1n}.0`;
  return `${major}.${minor}.${BigInt(patch) + 1n}`;
}

if (import.meta.main) {
  const tags = (...args) => execFileSync("git", ["tag", "--sort=-version:refname", ...args], { encoding: "utf8" }).split("\n");
  const version = releaseVersion(tags(), tags("--points-at", "HEAD"), process.env.RELEASE_BUMP);
  if (process.argv.includes("--stamp")) {
    if (process.env.GITHUB_ACTIONS !== "true") throw new Error("Stamp only in an Actions checkout");
    for (const file of [
      "package.json", "package-lock.json", "packages/analyzer/package.json", "packages/cli/package.json",
      "apps/web/package.json", "apps/server/package.json",
      "packages/analyzer/src/features/architecture/domain/seed-runtime-catalog.json",
      "packages/analyzer/src/features/seed/infrastructure/generation/system-runtime.ts",
      "packages/analyzer/src/features/analysis/composition/operations/eslint-plugin.ts",
      "packages/analyzer/src/features/analysis/infrastructure/eslint/xstate-eslint-config.ts",
      "scripts/acceptance/lifecycle.mjs",
    ]) {
      const source = readFileSync(file, "utf8");
      const stamped = source.replaceAll('"0.0.0-local"', JSON.stringify(version));
      if (source === stamped) throw new Error(`Missing local version marker in ${file}`);
      writeFileSync(file, stamped);
    }
  }
  console.log(version);
}
