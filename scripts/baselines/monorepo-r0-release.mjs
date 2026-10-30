import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
if (process.argv.length !== 3) throw new Error("Usage: node scripts/baselines/monorepo-r0-release.mjs <report.json>");
const names = ["@repoatlas/analyzer", "@repoatlas/cli", "fastify", "pnpm"];
const observations = [];
for (const name of names) {
  const url = `https://registry.npmjs.org/${encodeURIComponent(name)}`;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    const body = await response.json();
    const latest = body.versions?.[body["dist-tags"]?.latest];
    observations.push({
      name, url, status: response.status,
      versions: response.ok && name.startsWith("@repoatlas/") ? Object.keys(body.versions ?? {}) : null,
      distTags: response.ok ? body["dist-tags"] ?? {} : null,
      latest: latest ? { version: latest.version, engines: latest.engines ?? null } : null,
      error: response.ok ? null : body.error ?? "registry request failed",
    });
  } catch (error) {
    observations.push({ name, url, status: null, versions: null, distTags: null, error: error.message });
  }
}
const manifests = Object.fromEntries(["analyzer", "cli"].map((name) => [name,
  JSON.parse(readFileSync(new URL(`../../packages/${name}/package.json`, import.meta.url), "utf8")),
]));
const report = {
  apiVersion: "repoatlas.monorepo-r0-release/v1",
  generatedAt: new Date().toISOString(),
  baseRevision: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  localTags: execFileSync("git", ["tag", "--list"], { cwd: root, encoding: "utf8" }).trim().split("\n").filter(Boolean),
  localVersions: { analyzer: manifests.analyzer.version, cli: manifests.cli.version },
  cliAnalyzerDependency: manifests.cli.dependencies["@repoatlas/analyzer"],
  observations,
  decision: {
    productMilestone: "1.0.0",
    packageVersion: "2.0.0",
    action: "Preserve local package versions and the exact CLI dependency. Do not infer unpublished history from E404 or change package names.",
    privateHistory: "not-verified",
    scopeOwnership: "not-verified",
    publication: "R12 requires an authorized owner, private registry history and available version verification before publication; this probe does not publish.",
  },
};
writeFileSync(process.argv[2], `${JSON.stringify(report, null, 2)}\n`);
console.log(`Registry observations saved to ${process.argv[2]}; package versions preserved at 2.0.0.`);
if (observations.some(({ status }) => status !== 200 && status !== 404)) process.exitCode = 1;
