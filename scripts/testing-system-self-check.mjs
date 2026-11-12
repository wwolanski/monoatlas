import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { loadConfig } from "@repoatlas/analyzer/config";
import { runTestingSystem, verifyTestingEvidence } from "@repoatlas/analyzer/testing";
import { assertIsolatedTemporaryRoot } from "./acceptance/isolated-scratch.mjs";
import { inputEvidence } from "./release/input-evidence.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== "--output")) throw new Error("Usage: testing-system-self-check.mjs [--output receipt.json]");
const destination = path.resolve(args[1] ?? path.join(assertIsolatedTemporaryRoot(), `repoatlas-self-tests-${Date.now()}`, "receipt.json"));
let existingParent = path.dirname(destination);
while (!fs.existsSync(existingParent)) existingParent = path.dirname(existingParent);
assertIsolatedTemporaryRoot(existingParent);
fs.mkdirSync(path.dirname(destination), { recursive: true });
assertIsolatedTemporaryRoot(path.dirname(destination));
const inputs = inputEvidence(root);
const config = loadConfig(root);
const gate = config.testingSystem.gates.find(({ id }) => id === "ci");
if (!gate) throw new Error("The RepoAtlas repository must declare its ci test gate.");
const report = { apiVersion: "repoatlas.testing-self-acceptance/v1", status: "running", startedAt: new Date().toISOString(),
  inputFingerprint: inputs.inputFingerprint, revision: inputs.commit,
  environment: { node: process.version, platform: process.platform, arch: os.arch() }, suites: [] };
const save = () => fs.writeFileSync(destination, JSON.stringify(report, null, 2) + "\n");
save();
try {
  for (const selected of gate.requiredSuites) for (const variant of selected.variants) {
    report.activeSuite = { suite: selected.suite, variant };
    save();
    console.log(`Running ${selected.suite}/${variant}`);
    const started = performance.now();
    const result = await runTestingSystem({ root, suite: selected.suite, variant });
    const artifact = `${selected.suite}-${variant}.json`;
    fs.writeFileSync(path.join(path.dirname(destination), artifact), JSON.stringify(result) + "\n");
    report.suites.push({ suite: selected.suite, variant, status: result.status, exitCode: result.exitCode,
      elapsedMs: Math.round(performance.now() - started), artifact });
    console.log(`${selected.suite}/${variant}: ${result.status}`);
    delete report.activeSuite;
    save();
  }
  const verified = await verifyTestingEvidence({ root, gate: gate.id });
  fs.writeFileSync(path.join(path.dirname(destination), "gate.json"), JSON.stringify(verified) + "\n");
  report.gate = { status: verified.status, exitCode: verified.exitCode, artifact: "gate.json" };
  report.inputsUnchanged = inputEvidence(root).inputFingerprint === inputs.inputFingerprint;
  report.status = report.inputsUnchanged && report.suites.every(({ exitCode }) => exitCode === 0) && verified.exitCode === 0 ? "passed" : "failed";
} catch (error) {
  report.status = "failed";
  report.error = { message: error.message, stack: error.stack };
} finally {
  report.finishedAt = new Date().toISOString();
  save();
  console.log(`RepoAtlas test gate: ${report.status}; receipt ${destination}`);
  if (report.status !== "passed") process.exitCode = 1;
}
