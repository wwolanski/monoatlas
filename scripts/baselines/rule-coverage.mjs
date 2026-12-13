// Audit a saved public analysis without changing the execution plan or rerunning providers.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { getRuleGuide, getRuleInspection } from "@monoatlas/analyzer/architecture";

const appendix = new URL("../../docs/design/rule-coverage/projekt-wdrozenia.md", import.meta.url);
const design = existsSync(appendix) ? readFileSync(appendix, "utf8") : undefined;
const requirements = new Map();
for (const line of design?.split("\n") ?? []) {
  if (!/^\| E\d \| [A-Z]+-\d+ \|/.test(line)) continue;
  const [stage, id, summary, before, target, , condition] = line.slice(2).split(" | ");
  assert(!requirements.has(id), "Duplicate requirement " + id);
  requirements.set(id, { stage, summary, before, target, condition });
}
if (design !== undefined) assert.equal(requirements.size, 357, "Review the original appendix A before changing the audit");
const guide = new Map(getRuleGuide().map((entry) => [entry.code, entry]));
for (const id of requirements.keys()) assert(guide.has(id), "Missing public ID, review migration for " + id);
assert.deepEqual([...guide.values()].filter((entry) => entry.kind === "project-validation").map(({ code }) => code), ["TYPECHECK-001"]);

if (!process.argv[2]) throw new Error("Usage: node scripts/baselines/rule-coverage.mjs analysis.json [--json]");
const report = JSON.parse(readFileSync(process.argv[2], "utf8"));
const registry = JSON.parse(readFileSync(new URL(
  "../../packages/analyzer/tests/fixtures/registry-baselines/testing-system-registry-baseline.json", import.meta.url), "utf8"));
const references = new Map(registry.entries.map(({ contract, references }) => [contract.code, references]));
const profiles = new Map([["repository", "R"]]);
for (const app of report.repository.applications) {
  const role = { "react-client": "K", "node-server": "S" }[app.profile.id];
  if (role) profiles.set("application:" + app.id, role);
}
for (const pkg of report.repository.packages) profiles.set("package:" + pkg.id, "P");

function ownerKey(owner) {
  if (typeof owner === "string") return owner;
  if (owner?.kind === "repository") return "repository";
  if (owner?.packageId) return "package:" + owner.packageId;
  if (owner?.applicationId) return "application:" + owner.applicationId;
  return "unknown";
}

const byRule = Map.groupBy(report.execution.records, (record) => record.ruleId);
const controls = Map.groupBy(report.policy.controls, (control) => control.ruleId);
const findings = Map.groupBy(report.diagnostics, (diagnostic) => diagnostic.ruleId);
function card(code) {
  const original = requirements.get(code);
  const entry = guide.get(code);
  const { rule, configuration } = getRuleInspection(code);
  assert.equal(rule.id, code);
  assert.equal(rule.kind, entry.kind);
  assert(rule.reason && rule.fix && rule.executors.length, code);
  const supported = entry.possibleWorkspaces.map((profile) => ({ client: "K", server: "S", package: "P" })[profile]);
  // An empty workspace list alone cannot establish repository ownership.
  if (entry.targets?.length && entry.targets.every(({ profiles }) =>
    profiles.length === 1 && profiles[0] === "repository")) supported.push("R");
  const records = byRule.get(code) ?? [];
  const observations = {};
  for (const record of records) {
    const profile = profiles.get(ownerKey(record.owner)) ?? "?";
    const counters = observations[profile] ??= {};
    const key = record.status + "/" + record.scope.coverage;
    counters[key] = (counters[key] ?? 0) + 1;
  }
  return { code, original, supported, observations, rule, configuration, targets: entry.targets,
    references: references.get(code),
    relatedRules: entry.relatedRules, controls: controls.get(code) ?? [], records, findings: findings.get(code) ?? [] };
}

const cards = [...guide.keys()].sort().map(card);
if (process.argv.includes("--json")) {
  console.log(JSON.stringify({
    referenceLimitations: registry.evidenceLimitations, command: report.command, freshness: report.freshness, performance: report.performance,
    unassigned: byRule.get(undefined)?.length ?? 0, cards,
  }));
} else {
  console.log("# Katalog i obserwacje z samokontroli\n");
  if (!design) console.log("Brak załącznika A. Kolumny bazy i celu pozostają puste.\n");
  console.log("Polecenie `" + report.command + "`, aktualność `" + report.freshness.status + "`. " +
    "K oznacza klienta, S serwer, P pakiet, R repozytorium. Zakres bazowy i cel pochodzą z załącznika A. " +
    "Kolumna katalogu pokazuje możliwy zakres. Liczby oznaczają rekordy completed/observed wśród wszystkich rekordów z danym ID i właścicielem. " +
    "Kreska oznacza brak takiego rekordu. Każdy wynik dotyczy tylko zarejestrowanego zakresu. " +
    "Pełny odbiór semantyczny wymaga odrębnych prób pozytywnych i negatywnych, kontroli, wyjątków oraz inspekcji.\n");
  console.log("Ostatnie dwie kolumny wskazują liczbę plików testów i scenariusze instalacyjne odwołujące się wprost do ID. Wzmianka może dotyczyć innego profilu lub samej metadanej. Szczegóły zawiera wariant `--json`.\n");
  console.log("| ID | Baza | Cel | Katalog | K | S | P | R | Diagnozy | Pliki testów | Scenariusze |");
  console.log("|---|---|---|---|---|---|---|---|---|---|---|");
  for (const { code, original, supported, observations, references: refs, findings: issues } of cards) {
    const counts = [..."KSPR"].map((profile) => {
      const states = observations[profile];
      if (!states) return "—";
      return (states["completed/observed"] ?? 0) + "/" + Object.values(states).reduce((a, b) => a + b, 0);
    });
    console.log("| " + [code, original?.before ?? "—", original?.target ?? "—", supported.join("") || "?",
      ...counts, issues.length, refs?.sourceTests.length ?? "?", refs?.acceptanceCorpora.join(", ") || "—"].join(" | ") + " |");
  }
}
