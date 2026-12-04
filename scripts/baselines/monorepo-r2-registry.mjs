import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildBaseline, serializeBaseline } from "./monorepo-r0-registry.mjs";

const scriptPath = fileURLToPath(import.meta.url);
const repositoryRoot = path.resolve(path.dirname(scriptPath), "../..");
const snapshotPath = path.join(repositoryRoot, "packages/analyzer/tests/fixtures/registry-baselines/r2-registry-baseline.json");
const expectedCounts = { total: 203, rule: 202, "project-validation": 1 };
const apiVersion = "repoatlas.monorepo-r2-registry-baseline/v1";

function run() {
  const write = process.argv.slice(2);
  if (write.length > 1 || (write.length === 1 && write[0] !== "--write")) {
    throw new Error("Usage: node scripts/baselines/monorepo-r2-registry.mjs [--write]");
  }
  const serialized = serializeBaseline(buildBaseline({ expectedCounts, apiVersion })) + "\n";
  if (write[0] === "--write") {
    fs.mkdirSync(path.dirname(snapshotPath), { recursive: true });
    fs.writeFileSync(snapshotPath, serialized);
    console.log("Wrote " + path.relative(repositoryRoot, snapshotPath) + ".");
    return;
  }
  if (!fs.existsSync(snapshotPath)) {
    throw new Error("Baseline is missing: " + path.relative(repositoryRoot, snapshotPath) + ". Run with --write to create it.");
  }
  const existing = fs.readFileSync(snapshotPath, "utf8");
  if (existing !== serialized) {
    throw new Error("Registry baseline drift detected in " + path.relative(repositoryRoot, snapshotPath) + ". Review the contract change, then run with --write to accept it.");
  }
  console.log("Registry baseline matches " + path.relative(repositoryRoot, snapshotPath) + " (" + expectedCounts.total + " entries).");
}

if (path.resolve(process.argv[1] ?? "") === scriptPath) run();
