import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import { createServer } from "node:http";
import path from "node:path";

// The acceptance controller owns this service. A lease is valid only for the
// current suite. The two clients must finish in order before teardown.
export async function verifyExclusiveService({ root, testing, config, writeJson }) {
  const identity = randomUUID();
  const calls = [];
  let owner = null;
  const server = createServer((request, response) => {
    if (!owner || request.url !== "/" + owner) {
      response.writeHead(409).end();
      return;
    }
    calls.push(owner);
    response.end(identity);
  });
  const contender = createServer();
  const clients = [
    ["server-unit", "node", "services/api/tests/src/modules/orders/order.unit.test.mjs"],
    ["browser-e2e", "chromium", "apps/storefront/tests/e2e/order.e2e.test.js"],
  ];
  const original = new Map(clients.map(([, , file]) => [path.join(root, file), fs.readFileSync(path.join(root, file))]));
  const declaration = structuredClone(config);
  declaration.testingSystem.apiVersion = "monoatlas.testing-system/v3";
  for (const suite of declaration.testingSystem.suites) {
    suite.executionPolicy = clients.some(([id]) => id === suite.id)
      ? { environmentProof: "none", maxWorkers: 1, maxConcurrency: null, budget: null } : null;
  }
  const budgets = [];
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const port = server.address().port;
    contender.listen(port, "127.0.0.1");
    await assert.rejects(once(contender, "listening"), { code: "EADDRINUSE" });
    writeJson(root, ".monoatlas/config.yaml", declaration);
    const url = "http://127.0.0.1:" + port;
    for (const [suite, , file] of clients) {
      fs.appendFileSync(path.join(root, file), `
test("verifies the exclusive service owner", async () => {
  const reply = await fetch("${url}/${suite}");
  if (!reply.ok || await reply.text() !== "${identity}") throw new Error("Wrong service owner");
});
`);
    }
    for (const [suite, variant] of clients) {
      owner = suite;
      const denied = await fetch(url + "/foreign");
      assert.equal(denied.status, 409);
      await denied.text();
      const result = await testing.runTestingSystem({ root, suite, variant });
      owner = null;
      assert.equal(result.exitCode, 0, JSON.stringify({ suite, status: result.status,
        errors: result.errors, failures: result.runs?.flatMap((run) => run.errors) }));
      for (const run of result.runs) {
        assert.equal(run.executionBudget.applied.maxWorkers, 1);
        assert.equal(run.attempts.length, run.discovery.cases.length);
        budgets.push({ suite, workers: 1, cases: run.attempts.length });
      }
    }
    assert.deepEqual(calls, clients.map(([suite]) => suite));
    return { id: "exclusive-service", status: "passed", calls, budgets };
  } finally {
    for (const service of [contender, server]) if (service.listening) {
      service.closeAllConnections();
      await new Promise((resolve) => service.close(resolve));
    }
    for (const [file, contents] of original) fs.writeFileSync(file, contents);
    writeJson(root, ".monoatlas/config.yaml", config);
  }
}
