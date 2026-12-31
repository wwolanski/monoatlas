import { spawnSync } from "node:child_process";
import path from "node:path";

// Keep each installed consumer in its own process and stop at the first failure.
const suites = [
  "lifecycle",
  "architecture-enforcement",
  "config-layout",
  "client-starters",
  "policy-projection-consumer",
  "react",
  "styles",
  "ui-presentation-style-policy",
  "query",
  "state",
  "zustand",
  "xstate",
  "global-state",
  "core-boundaries",
  "server-architecture",
  "server-projection",
  "server-empty-boundaries",
  "server-storage-binding",
  "server-runtime",
  "server-background-runtime",
  "system-runtime",
  "custom-system",
  "package-core",
  "consumer-tooling",
  "type-locality",
  "port-type-locality",
  "ports-and-adapters",
  "semantic-port-types",
  "composition-port-bindings",
  "readiness-pilot",
  "repository-model",
  "rule-coverage-consumer",
  "workspace-graph",
  "package-lifecycle",
  "quality-knip",
  "monorepo-changes",
  "repository-review",
  "analysis-scaling",
  "beta-pilot",
  "cs2-consumer-remediation",
  "testing-system",
  "testing-session",
  "node-coverage",
  "testing-context",
];

const [selected, ...args] = process.argv.slice(2);
if (selected === "--list" && !args.length) {
  console.log(suites.toSorted().join("\n"));
} else if (selected !== undefined && !suites.includes(selected)) {
  console.error("Unknown acceptance suite: " + selected + ". Run npm run test:acceptance -- --list for names.");
  process.exitCode = 1;
} else {
  for (const suite of selected ? [selected] : suites) {
    console.log("Running acceptance suite " + suite);
    const file = path.join(import.meta.dirname, suite + ".mjs");
    const result = spawnSync(process.execPath, [file, ...args], { stdio: "inherit" });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      process.exitCode = result.status ?? 1;
      break;
    }
  }
}
