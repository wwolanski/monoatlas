import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// Include uncommitted implementation inputs; generated reports cannot attest themselves.
export function inputEvidence(root) {
  const git = (args) => {
    const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    if (result.error || result.status !== 0) throw new Error(`Cannot collect git input evidence: ${result.error?.message ?? result.stderr}`);
    return result.stdout;
  };
  const names = git(["ls-files", "--cached", "--others", "--exclude-standard", "-z", "--",
    "packages", "apps", "scripts", "tests", ".github", ".repoatlas", "README.md", "package.json", "package-lock.json",
    "*.config.js", "tsconfig*.json", "knip.config.js", "eslint.config.js",
    "docs/plans", ":(glob)docs/*.md"]);
  const files = [...new Set(names.split("\0").filter((name) => name &&
    name !== "docs/plans/monorepo-1.0.0/implementation/r11-readiness.json"))].sort().map((name) => {
    const filename = path.join(root, name);
    let contents = fs.existsSync(filename) ? fs.readFileSync(filename) : null;
    // Checkout line endings differ between platforms; the program text does not.
    if (contents && /\.(?:md|[cm]?jsx?|tsx?|json|ya?ml|css|html|svg|txt|sh|lock)$/.test(name)) {
      contents = contents.toString("utf8").replaceAll("\r\n", "\n");
    }
    return { path: name, sha256: fs.existsSync(filename)
      ? createHash("sha256").update(contents).digest("hex") : "deleted" };
  });
  return { commit: git(["rev-parse", "HEAD"]).trim(),
    inputFingerprint: createHash("sha256").update(JSON.stringify(files)).digest("hex"), files };
}
