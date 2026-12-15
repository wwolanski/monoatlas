import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { loadConfig } from "@monoatlas/analyzer/config";
import { inspectTestingSystem, runTestingSystem, verifyTestingEvidence } from "@monoatlas/analyzer/testing";
import { assertIsolatedTemporaryRoot } from "./acceptance/isolated-scratch.mjs";
import { inputEvidence } from "./release/input-evidence.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== "--output")) throw new Error("Usage: testing-system-self-check.mjs [--output receipt.json]");
const destination = path.resolve(args[1] ?? path.join(assertIsolatedTemporaryRoot(), `monoatlas-self-tests-${Date.now()}`, "receipt.json"));
let existingParent = path.dirname(destination);
while (!fs.existsSync(existingParent)) existingParent = path.dirname(existingParent);
assertIsolatedTemporaryRoot(existingParent);
fs.mkdirSync(path.dirname(destination), { recursive: true });
assertIsolatedTemporaryRoot(path.dirname(destination));
const inputs = inputEvidence(root);
const config = loadConfig(root);
const gate = config.testingSystem.gates.find(({ id }) => id === "ci");
if (!gate) throw new Error("The MonoAtlas repository must declare its ci test gate.");
const report = { apiVersion: "monoatlas.testing-self-acceptance/v1", status: "running", startedAt: new Date().toISOString(),
  inputFingerprint: inputs.inputFingerprint, revision: inputs.commit,
  environment: { node: process.version, platform: process.platform, arch: os.arch() }, suites: [] };
const save = () => fs.writeFileSync(destination, JSON.stringify(report, null, 2) + "\n");
save();
try {
  const verified = await runTestingSystem({ root, gate: gate.id, force: true,
    onProgress(event) {
      if (event.status === "completed") return;
      report.phase = event.phase;
      if (event.suiteId) report.activeSuite = { suite: event.suiteId, variant: event.variantId, shard: event.shard };
      save();
      console.log([event.phase, event.suiteId, event.variantId, event.shard].filter(Boolean).join(" "));
    } });
  for (const result of verified.results ?? []) {
    const artifact = `${result.suiteId}-${result.variantId}.json`;
    fs.writeFileSync(path.join(path.dirname(destination), artifact), JSON.stringify(result) + "\n");
    report.suites.push({ suite: result.suiteId, variant: result.variantId, status: result.status,
      exitCode: result.exitCode, reused: result.reused, artifact });
  }
  delete report.activeSuite;
  report.session = verified.session;
  report.performance = verified.performance;
  fs.writeFileSync(path.join(path.dirname(destination), "gate.json"), JSON.stringify(verified) + "\n");
  report.gate = { status: verified.status, exitCode: verified.exitCode, artifact: "gate.json" };
  const expected = gate.requiredSuites.flatMap(({ suite, variants }) => variants.map((variant) => [suite, variant]));
  const matchesGate = (results) => results?.length === expected.length && expected.every(([suite, variant]) =>
    results.filter((result) => result.suiteId === suite && result.variantId === variant).length === 1);
  report.completeFreshRun = matchesGate(verified.results) && verified.results.every(({ reused }) => reused === false);
  if (verified.exitCode === 0 && report.completeFreshRun) {
    for (const [phase, operation] of [["verify", verifyTestingEvidence], ["inspect", inspectTestingSystem], ["reuse", runTestingSystem]]) {
      report.phase = phase;
      save();
      const result = await operation(phase === "inspect" ? { root } : { root, gate: gate.id });
      const artifact = phase + ".json";
      fs.writeFileSync(path.join(path.dirname(destination), artifact), JSON.stringify(result) + "\n");
      report[phase] = { status: result.status, exitCode: result.exitCode, artifact };
      if (result.exitCode !== 0) throw new Error(`${phase} failed with status ${result.status}`);
      if (phase === "reuse" && (!matchesGate(result.results) || result.results.some(({ reused }) => reused !== true))) {
        throw new Error("Unchanged inputs did not reuse the complete set of gate variants.");
      }
    }
  }
  report.inputsUnchanged = inputEvidence(root).inputFingerprint === inputs.inputFingerprint;
  report.status = report.completeFreshRun && report.inputsUnchanged && report.suites.every(({ exitCode }) => exitCode === 0) && verified.exitCode === 0 ? "passed" : "failed";
} catch (error) {
  report.status = "failed";
  report.error = { message: error.message, stack: error.stack };
} finally {
  report.finishedAt = new Date().toISOString();
  save();
  console.log(`MonoAtlas test gate: ${report.status}; receipt ${destination}`);
  if (report.status !== "passed") process.exitCode = 1;
}
