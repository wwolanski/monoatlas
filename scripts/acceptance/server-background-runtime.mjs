import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-server-background-runtime-"));
const toolsRoot = path.join(scratch, "installed-consumer");
const projectRoot = path.join(scratch, "generated-project");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const offline = process.env.REPOATLAS_ACCEPTANCE_OFFLINE === "1";

function run(executable, args, cwd, expected = [0], timeout = 600_000) {
  const result = spawnSync(executable, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    timeout,
    env: { ...process.env, CI: "1", NO_COLOR: "1", npm_config_audit: "false", npm_config_fund: "false" },
  });
  if (result.error) throw result.error;
  assert.ok(expected.includes(result.status),
    `${executable} ${args.join(" ")} exited ${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
  return result;
}

function write(root, relative, contents) {
  const target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
}

function installTools() {
  fs.mkdirSync(toolsRoot, { recursive: true });
  write(toolsRoot, "package.json", JSON.stringify({ name: "repoatlas-server-background-consumer", version: "1.0.0", private: true, type: "module" }, null, 2));
  const tarballs = ["analyzer", "cli"].map((name) => {
    const packed = JSON.parse(run(npm, ["pack", "--json", "--pack-destination", scratch], path.join(repository, "packages", name)).stdout)[0];
    return path.join(scratch, packed.filename);
  });
  run(npm, ["install", ...(offline ? ["--offline"] : []), "--no-save", "--no-package-lock", ...tarballs], toolsRoot);
  const consumerRequire = createRequire(path.join(toolsRoot, "package.json"));
  return {
    architecture: consumerRequire("@repoatlas/analyzer/architecture"),
    cli: path.join(toolsRoot, "node_modules/@repoatlas/cli/bin/repoatlas.js"),
    tarballs,
  };
}

function materialize(entries) {
  fs.mkdirSync(projectRoot, { recursive: true });
  for (const entry of entries) {
    if (entry.kind === "directory") fs.mkdirSync(path.join(projectRoot, entry.path), { recursive: true });
    else write(projectRoot, entry.path, entry.content);
  }
}

function cliCheck(cli, expected = [0]) {
  const result = run(process.execPath, [cli, "check", "--owner", "api", "--format", "json", "--full"], projectRoot, expected);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report.errors, []);
  return report;
}

try {
  const { architecture: api, cli } = installTools();
  const design = api.createServerSeedDesign({ applicationId: "api", root: "server", units: ["orders"], starters: false, example: false, http: false });
  assert.equal(design.apiVersion, "repoatlas.server-seed-design/v2");
  assert.ok(design.architecture.modules.orders,
    "canonical server owner architecture must declare modules in its named module map");
  assert.equal(Object.hasOwn(design.architecture.modules.orders, "portsAndAdapters"), false,
    "private module projection fields must stay out of the canonical module declaration");
  assert.equal(typeof design.architecture.modules.orders.extensions["ports-and-adapters"], "boolean");
  const server = api.createServerArchitecture({ units: ["orders"], portsAndAdapters: false });
  const schedule = api.createServerSchedule(server);
  schedule.jobs = [{ id: "order-cleanup", handler: { module: "orders", export: "runOrderCleanup" }, schedule: { everyMs: 60_000 } }];
  const workers = api.createServerWorkers(server);
  workers.bootstrap = { file: "src/app/bootstrap/worker-process.ts", export: "startWorkerProcess" };
  workers.queues = ["order-confirmations"];
  workers.consumers = [{ id: "send-confirmation", queue: "order-confirmations", handler: { module: "orders", export: "handleExampleMessage" } }];
  workers.adapter = { kind: "custom", file: "src/app/assembly/custom-worker-adapter.ts", export: "createCustomWorkerAdapter" };
  const ownerArchitecture = api.projectOwnerArchitecture("node-server", design.architecture).architecture;
  ownerArchitecture.schedule = schedule;
  ownerArchitecture.workers = workers;
  design.architecture = api.authorOwnerArchitecture("node-server", ownerArchitecture);
  assert.ok(design.architecture.extensions.schedule && design.architecture.extensions.workers,
    "background runtime must be authored under canonical server extensions");
  materialize(api.createServerSeedProject(design).entries);
  run("git", ["init", "--quiet"], projectRoot);
  run(npm, ["install", ...(offline ? ["--offline"] : []), "--no-audit", "--no-fund"], projectRoot);
  run(npm, ["run", "typecheck", "--workspace", "@repoatlas/api"], projectRoot);

  write(projectRoot, "server/src/app/assembly/custom-worker-adapter.ts", `import type { QueueMessage, WorkerRegistration, WorkerRuntime } from "../../shared/server-runtime.types.ts";

export class IndependentWorkerAdapter implements WorkerRuntime {
  readonly #consumers = new Map<string, WorkerRegistration[]>();
  deliveredMessages = 0;
  #closed = false;

  async register(consumer: WorkerRegistration): Promise<void> {
    await new Promise<void>((resolve) => setImmediate(resolve));
    if (this.#closed) throw new Error("closed");
    const registrations = this.#consumers.get(consumer.queue) ?? [];
    registrations.push(consumer);
    this.#consumers.set(consumer.queue, registrations);
  }

  async enqueue(queue: string, message: QueueMessage): Promise<void> {
    if (this.#closed) throw new Error("closed");
    const registrations = this.#consumers.get(queue) ?? [];
    if (!registrations.length) throw new Error("unregistered queue");
    for (const consumer of registrations) await consumer.handler(message);
    this.deliveredMessages += 1;
  }

  async close(): Promise<void> {
    this.#closed = true;
    this.#consumers.clear();
  }
}

export async function createCustomWorkerAdapter(): Promise<IndependentWorkerAdapter> {
  console.log("custom-worker-adapter-started");
  return new IndependentWorkerAdapter();
}
`);
  write(projectRoot, "server/tests/integration/custom-worker.integration.test.ts", `/*
 * @scenario-id custom-worker-delivery
 * @targets application:api
 * @scenario A project-owned adapter delivers a message through the configured worker.
 * @flow Worker registration → custom queue delivery → module handler.
 * @expect One delivery is observed before the adapter closes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createCustomWorkerAdapter } from "../../src/app/assembly/custom-worker-adapter.ts";
import { startWorkers } from "../../src/app/assembly/start-workers.ts";

test("the project-owned worker runtime delivers to its registered consumer", async () => {
  const runtime = await createCustomWorkerAdapter();
  try {
    await startWorkers(runtime);
    await runtime.enqueue("order-confirmations", { id: "custom-adapter-probe", text: "message" });
    assert.equal(runtime.deliveredMessages, 1);
  } finally {
    await runtime.close();
  }
});
`);

  const clean = cliCheck(cli);
  for (const ruleId of ["SCHEDULE-001", "SCHEDULE-002", "SCHEDULE-004", "SCHEDULE-008", "WORKER-001", "WORKER-002", "WORKER-004", "WORKER-005", "WORKER-008", "WORKER-012", "WORKER-013"]) {
    assert.ok(clean.execution?.records?.some((entry) => entry.ruleId === ruleId && entry.status === "completed"),
      `expected a completed ${ruleId} execution in the installed consumer report`);
  }
  run(npm, ["test", "--workspace", "@repoatlas/api"], projectRoot);
  run(npm, ["run", "typecheck", "--workspace", "@repoatlas/api"], projectRoot);
  run(npm, ["run", "build", "--workspace", "@repoatlas/api"], projectRoot);
  const workerProcess = run(npm, ["run", "start:workers", "--workspace", "@repoatlas/api"], projectRoot);
  assert.match(workerProcess.stdout, /custom-worker-adapter-started/,
    "expected the emitted worker bootstrap to instantiate its authored adapter");

  const registration = path.join(projectRoot, "server/src/app/assembly/start-workers.ts");
  const original = fs.readFileSync(registration, "utf8");
  fs.writeFileSync(registration, original.replace('queue: "order-confirmations"', 'queue: "wrong-queue"'));
  const changed = cliCheck(cli, [1]);
  assert.ok(changed.diagnostics.some((diagnostic) => diagnostic.ruleId === "WORKER-005"),
    `expected WORKER-005 after changing the queue binding; got ${JSON.stringify(changed.diagnostics)}`);

  console.log("Server background runtime installed-consumer acceptance passed.");
} finally {
  if (process.env.REPOATLAS_KEEP_SERVER_ACCEPTANCE !== "1") fs.rmSync(scratch, { recursive: true, force: true });
  else console.log(`Kept acceptance workspace at ${scratch}`);
}
