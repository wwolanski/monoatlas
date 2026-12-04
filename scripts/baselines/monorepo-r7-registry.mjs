import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildBaseline, serializeBaseline } from "./monorepo-r0-registry.mjs";

const scriptPath = fileURLToPath(import.meta.url);
const repositoryRoot = path.resolve(path.dirname(scriptPath), "../..");
const snapshotPath = path.join(repositoryRoot, "packages/analyzer/tests/fixtures/registry-baselines/r7-registry-baseline.json");
const expectedCounts = { total: 235, rule: 234, "project-validation": 1 };

function run() {
  const args = process.argv.slice(2);
  if (args.length > 1 || args.length === 1 && args[0] !== "--write") throw new Error("Usage: node scripts/baselines/monorepo-r7-registry.mjs [--write]");
  const serialized = serializeBaseline(buildBaseline({ expectedCounts, apiVersion: "repoatlas.monorepo-r7-registry-baseline/v1",
    additionalAcceptanceCorpora: [
      ["server-runtime", "scripts/acceptance/server-runtime.mjs", "Fastify seed, static transport requirements and emitted process lifecycle installed-consumer scenarios."],
      ["system-runtime", "scripts/acceptance/system-runtime.mjs", "Client/server contracts, real browser transport, integration activation and durable PostgreSQL installed-consumer scenarios."],
      ["quality-tools", "scripts/acceptance/quality-knip.mjs", "Knip analysis modes, configuration, workspace/source mapping and execution integrity installed-consumer scenarios."],
      ["consumer-tooling", "scripts/acceptance/consumer-tooling.mjs", "Installed consumer checks for regex diagnostic controls, explicit TypeScript import extensions and JSON declaration dependencies."],
    ],
  })) + "\n";
  if (args[0] === "--write") {
    fs.mkdirSync(path.dirname(snapshotPath), { recursive: true });
    fs.writeFileSync(snapshotPath, serialized);
    console.log("Wrote " + path.relative(repositoryRoot, snapshotPath) + ".");
    return;
  }
  if (!fs.existsSync(snapshotPath) || fs.readFileSync(snapshotPath, "utf8") !== serialized) throw new Error("R7 registry baseline drift. Review the contract change before running with --write.");
  console.log("R7 registry baseline matches (" + expectedCounts.total + " entries).");
}

if (path.resolve(process.argv[1] ?? "") === scriptPath) run();
