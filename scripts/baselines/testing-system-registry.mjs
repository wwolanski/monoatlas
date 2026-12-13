import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildRegistrySnapshot, serializeRegistrySnapshot } from "./registry-snapshot.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const destination = path.join(root, "packages/analyzer/tests/fixtures/registry-baselines/testing-system-registry-baseline.json");
const args = process.argv.slice(2);
if (args.length > 1 || args.length === 1 && args[0] !== "--write") throw new Error("Usage: testing-system-registry.mjs [--write]");
const expectedCounts = { total: 357, rule: 356, "project-validation": 1 };
const baseline = serializeRegistrySnapshot(buildRegistrySnapshot({ expectedCounts,
  apiVersion: "monoatlas.testing-system-registry-baseline/v1", additionalAcceptanceCorpora: [
    ["testing-system", "scripts/acceptance/testing-system.mjs", "Installed runner discovery, execution, ownership, metadata, controls, coverage, and polyglot evidence."],
  ] })) + "\n";
if (args[0] === "--write") {
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, baseline);
  console.log(`Recorded reviewed testing-system registry contract (${expectedCounts.total} entries).`);
} else {
  if (!fs.existsSync(destination) || fs.readFileSync(destination, "utf8") !== baseline) throw new Error("Testing-system contract drift. Review before recording a new baseline with --write.");
  console.log(`Testing-system registry contract matches (${expectedCounts.total} entries).`);
}
