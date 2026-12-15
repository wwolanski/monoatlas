import assert from "node:assert/strict";

// The verifier callback models a trusted producer. It deliberately attests malformed
// receipts so structural rejection cannot be explained by an untrusted signature.
export async function verifyTamperCases({ testing, root, config, run, writeJson }) {
  const declaration = structuredClone(config);
  const system = declaration.testingSystem;
  const gate = system.gates[0];
  const suite = system.suites.find(({ id }) => id === gate.requiredSuites[0].suite);
  system.apiVersion = "monoatlas.testing-system/v3";
  for (const entry of system.suites) entry.executionPolicy = null;
  suite.executionPolicy = { environmentProof: "project", maxWorkers: 1, maxConcurrency: 2, budget: null };
  suite.retryPolicy.retries = 1;
  const verify = (evidence, trusted = true) => testing.verifyTestingEvidence({
    root, gate: gate.id, evidence, verifyImported: () => trusted,
  });
  const control = async () => {
    writeJson(root, ".monoatlas/config.yaml", declaration);
    const runs = run().value.runs;
    const valid = await verify(runs);
    assert.equal(valid.exitCode, 0, JSON.stringify({ status: valid.status,
      suites: valid.suites?.map(({ reasons }) => reasons), errors: valid.errors,
      negative: valid.findings?.filter(({ passed }) => passed === false).slice(0, 3) }));
    assert.equal(valid.passed, true);
    return runs;
  };
  const observations = {};
  const profiles = (run) => [...new Set([run.executionProfile, ...(run.executionProfiles ?? [])].filter(Boolean))];
  const flaky = (entry) => {
    const first = entry.attempts[0];
    entry.attempts.splice(0, 1, { ...first, status: "failed" }, { ...first, attempt: 2 });
  };
  const reject = async (runs, name, mutate, trusted = true) => {
    const copies = structuredClone(runs);
    mutate(copies[0], copies);
    const result = await verify(copies, trusted);
    observations[name] = { status: result.status, exitCode: result.exitCode, reasons: result.suites?.[0]?.reasons };
    assert.equal(result.passed, false, name);
    assert.ok([1, 2, 3].includes(result.exitCode) && result.status !== "configuration-error", name);
  };
  try {
    const runs = await control();
    await reject(runs, "missing-run", (_entry, all) => all.pop());
    await reject(runs, "missing-result", (entry) => entry.attempts.pop());
    await reject(runs, "duplicate-shard", (entry, all) => all.push(structuredClone(entry)));
    await reject(runs, "foreign-shard", (entry) => { entry.scope.shard = "2/2"; });
    await reject(runs, "missing-id", (entry) => { delete entry.runId; });
    await reject(runs, "foreign-project", (entry) => {
      for (const profile of profiles(entry)) profile.identity.projectId = "foreign";
    });
    await reject(runs, "wrong-version", (entry) => { entry.runner.version = "0.0.0"; });
    await reject(runs, "inputs-changed", (entry) => { entry.inputsUnchanged = false; });
    await reject(runs, "untrusted", () => {}, false);
    await reject(runs, "skip", (entry) => { entry.attempts[0].status = "skipped"; });
    await reject(runs, "flaky", flaky);
    gate.policy.allowQuarantine = true;
    const caseId = runs[0].attempts[0].caseId;
    system.quarantine = [{ suite: suite.id, caseId, variant: runs[0].scope.variantId,
      reason: "Test expired quarantine handling", maintainer: "acceptance", issue: "QA-1", expiresAt: "2000-01-01T00:00:00Z" }];
    const expired = await control();
    assert.equal(expired[0].attempts[0].caseId, caseId);
    await reject(expired, "expired-quarantine", flaky);
    assert.ok(observations["expired-quarantine"].reasons.some((reason) => reason.startsWith("flaky-case:")));
    assert.deepEqual(Object.fromEntries(Object.entries(observations).map(([name, value]) => [name, value.exitCode])), {
      "missing-run": 3, "missing-result": 2, "duplicate-shard": 2, "foreign-shard": 2, "missing-id": 2,
      "foreign-project": 2, "wrong-version": 2, "inputs-changed": 3, untrusted: 3, skip: 1, flaky: 1, "expired-quarantine": 1,
    });
    return observations;
  } finally {
    writeJson(root, ".monoatlas/config.yaml", config);
  }
}
