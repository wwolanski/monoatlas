import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildBaseline, serializeBaseline } from "./monorepo-r0-registry.mjs";

const scriptPath = fileURLToPath(import.meta.url);
const repositoryRoot = path.resolve(path.dirname(scriptPath), "../..");
const snapshotPath = path.join(repositoryRoot, "packages/analyzer/tests/fixtures/registry-baselines/r6-registry-baseline.json");
const expectedCounts = { total: 234, rule: 233, "project-validation": 1 };

function run() {
  const args = process.argv.slice(2);
  if (args.length > 1 || args.length === 1 && args[0] !== "--write") throw new Error("Usage: node scripts/baselines/monorepo-r6-registry.mjs [--write]");
  const serialized = serializeBaseline(buildBaseline({ expectedCounts, apiVersion: "repoatlas.monorepo-r6-registry-baseline/v1",
    additionalAcceptanceCorpora: [
      ["server-runtime", "scripts/acceptance/server-runtime.mjs", "Fastify seed, static transport requirements and emitted process lifecycle installed-consumer scenarios."],
      ["system-runtime", "scripts/acceptance/system-runtime.mjs", "Client/server contracts, real browser transport, integration activation and durable PostgreSQL installed-consumer scenarios."],
    ],
  })) + "\n";
  if (args[0] === "--write") {
    fs.mkdirSync(path.dirname(snapshotPath), { recursive: true });
    fs.writeFileSync(snapshotPath, serialized);
    console.log("Wrote " + path.relative(repositoryRoot, snapshotPath) + ".");
    return;
  }
  if (!fs.existsSync(snapshotPath) || fs.readFileSync(snapshotPath, "utf8") !== serialized) throw new Error("R6 registry baseline drift. Review the contract change before running with --write.");
  console.log("R6 registry baseline matches (" + expectedCounts.total + " entries).");
}

if (path.resolve(process.argv[1] ?? "") === scriptPath) run();
