import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { packageArchive } from "./package-archive.mjs";
import { loadSeedConfiguration, writeSeedConfiguration } from "./fixtures/seeded-configuration.mjs";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-system-runtime-"));
const toolsRoot = path.join(scratch, "installed-tools");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const offline = process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1";
const keepScratch = process.env.MONOATLAS_KEEP_SYSTEM_ACCEPTANCE === "1";
const receiptPath = process.env.MONOATLAS_SYSTEM_ACCEPTANCE_RECEIPT
  ? path.resolve(process.env.MONOATLAS_SYSTEM_ACCEPTANCE_RECEIPT)
  : null;
const pluginPackages = {
  jwt: "@fastify/jwt",
  cors: "@fastify/cors",
  rateLimit: "@fastify/rate-limit",
  helmet: "@fastify/helmet",
  multipart: "@fastify/multipart",
  openapiExport: "@fastify/swagger",
};
const evidence = {
  apiVersion: "monoatlas.system-runtime-acceptance/v1",
  versions: { node: process.version },
  platform: { os: process.platform, architecture: process.arch },
  artifacts: [],
  scenarios: [],
  limitations: [],
  externalDatabaseUrlIgnored: Boolean(process.env.DATABASE_URL),
};
const children = new Set();
let postgres = null;
let browser = null;
let successful = false;

function run(executable, args, cwd, {
  acceptedStatuses = [0],
  timeoutMs = 600_000,
  env = {},
} = {}) {
  const inheritedEnv = { ...process.env };
  for (const key of ["DATABASE_URL", "JWT_SECRET", "AUTH_SECRET"]) delete inheritedEnv[key];
  const result = spawnSync(executable, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: timeoutMs,
    env: {
      ...inheritedEnv,
      CI: "1",
      NO_COLOR: "1",
      npm_config_audit: "false",
      npm_config_fund: "false",
      ...env,
    },
  });
  if (result.error) throw result.error;
  assert.ok(acceptedStatuses.includes(result.status),
    `${executable} ${args.join(" ")} exited ${result.status}\nstdout:\n${result.stdout ?? ""}\nstderr:\n${result.stderr ?? ""}`);
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function write(root, relative, contents) {
  const target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
  return target;
}

function readJson(filename) {
  return JSON.parse(fs.readFileSync(filename, "utf8"));
}

function jsonFile(root, relative, value) {
  return write(root, relative, `${JSON.stringify(value, null, 2)}\n`);
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function record(id, detail = {}) {
  evidence.scenarios.push({ id, status: "passed", ...detail });
}

function parseCommandJson(result, label) {
  try {
    return JSON.parse(result.stdout);
  } catch (error) {
    throw new Error(`${label} did not emit JSON\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`, { cause: error });
  }
}

function cliCommand(cli, cwd, args, acceptedStatuses = [0], env = {}) {
  return parseCommandJson(run(process.execPath, [cli, ...args, "--format", "json", "--full"], cwd, { acceptedStatuses, env }),
    `installed CLI ${args.join(" ")}`);
}

function startProcess(executable, args, cwd, env = {}, { detached = false } = {}) {
  const inheritedEnv = { ...process.env };
  for (const key of ["DATABASE_URL", "JWT_SECRET", "AUTH_SECRET"]) delete inheritedEnv[key];
  const child = spawn(executable, args, {
    cwd,
    env: { ...inheritedEnv, CI: "1", NO_COLOR: "1", ...env },
    stdio: ["ignore", "pipe", "pipe"],
    detached,
  });
  child.stdoutText = "";
  child.stderrText = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => { child.stdoutText += chunk; });
  child.stderr.setEncoding("utf8").on("data", (chunk) => { child.stderrText += chunk; });
  child.closePromise = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => resolve({ code, signal }));
  });
  children.add(child);
  return child;
}

async function availablePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function waitForHttp(child, url, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Process exited before ${url} became healthy (code=${child.exitCode}, signal=${child.signalCode})\n${child.stdoutText}\n${child.stderrText}`);
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2_000) });
      const text = await response.text();
      if (response.ok) return { status: response.status, headers: Object.fromEntries(response.headers), text };
      lastError = new Error(`HTTP ${response.status}: ${text}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`Timed out waiting for ${url}: ${lastError?.message ?? "no response"}\n${child.stdoutText}\n${child.stderrText}`);
}

async function stopProcess(child, signal = "SIGTERM", timeoutMs = 20_000, { processGroup = false } = {}) {
  const leaderExited = child.exitCode !== null || child.signalCode !== null;
  if (processGroup && process.platform !== "win32") {
    try { process.kill(-child.pid, signal); }
    catch (error) {
      if (error?.code !== "ESRCH") throw error;
      if (leaderExited) return child.closePromise;
    }
  } else {
    if (leaderExited) return child.closePromise;
    child.kill(signal);
  }
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); });
  const closed = await Promise.race([child.closePromise, timeout]);
  clearTimeout(timer);
  assert.ok(closed, `Process did not exit after ${signal}\n${child.stdoutText}\n${child.stderrText}`);
  children.delete(child);
  return closed;
}

async function assertHttpUnavailable(url, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await fetch(url, { signal: AbortSignal.timeout(500) });
    } catch {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`HTTP server remained reachable after cleanup: ${url}`);
}

function npmRun(fixture, args, options = {}) {
  return run(npm, args, fixture.root, options);
}

async function installToolTarballs() {
  fs.mkdirSync(toolsRoot, { recursive: true });
  jsonFile(toolsRoot, "package.json", {
    name: "monoatlas-system-runtime-installed-tools",
    version: "1.0.0",
    private: true,
    type: "module",
  });
  const tarballs = ["analyzer", "cli"].map((name) => {
    const { filename, metadata: pack } = packageArchive(name, scratch);
    return {
      name,
      filename,
      sha256: sha256(fs.readFileSync(filename)),
      size: fs.statSync(filename).size,
      files: (pack.files ?? []).map(({ path: file }) => file).sort(),
    };
  });
  run(npm, ["install", ...(offline ? ["--offline"] : []), "--no-audit", "--no-fund", "--no-save", "--no-package-lock",
    ...tarballs.map(({ filename }) => filename)], toolsRoot);
  const consumerRequire = createRequire(path.join(toolsRoot, "package.json"));
  const cli = path.join(toolsRoot, "node_modules/@monoatlas/cli/bin/matlas.js");
  assert.ok(fs.existsSync(cli), "CLI must be loaded from its installed npm tarball");
  const architectureEntry = consumerRequire.resolve("@monoatlas/analyzer/architecture");
  const architecture = await import(pathToFileURL(architectureEntry).href);
  const configuration = consumerRequire("@monoatlas/analyzer/config");
  const workspaceEntry = consumerRequire.resolve("@monoatlas/analyzer/workspace");
  evidence.versions.npm = run(npm, ["--version"], toolsRoot).stdout.trim();
  evidence.versions.analyzer = readJson(path.join(toolsRoot, "node_modules/@monoatlas/analyzer/package.json")).version;
  evidence.versions.cli = readJson(path.join(toolsRoot, "node_modules/@monoatlas/cli/package.json")).version;
  evidence.artifacts.push(...tarballs.map(({ name, filename, sha256: digest, size, files }) => ({
    name, filename: path.basename(filename), sha256: digest, size, fileCount: files.length,
  })));
  return { cli, consumerRequire, architecture, configuration, workspaceEntry,
    analyzerTarball: tarballs.find(({ name }) => name === "analyzer").filename,
    cliTarball: tarballs.find(({ name }) => name === "cli").filename };
}

async function createFixture(name, designOptions, installed) {
  const root = path.join(scratch, "consumers", name);
  fs.mkdirSync(root, { recursive: true });
  const { architecture } = installed;
  const workspace = await import(pathToFileURL(installed.workspaceEntry).href);
  assert.equal(typeof architecture.createSystemSeedDesign, "function", "installed public architecture entry must export createSystemSeedDesign");
  assert.equal(typeof architecture.createSystemSeedProject, "function", "installed public architecture entry must export createSystemSeedProject");
  const design = architecture.createSystemSeedDesign(designOptions);
  assert.equal(design.apiVersion, "monoatlas.system-seed-design/v3");
  assert.equal(Object.hasOwn(design, "modules"), false, "system v3 seed must not persist top-level module projections");
  assert.ok(design.applications.api.architecture.extensions.http,
    "system v3 API architecture must declare HTTP under owner extensions");
  assert.ok(design.applications.api.architecture.modules.notes,
    "system v3 API modules must be declared as owner units");
  const project = architecture.createSystemSeedProject(design);
  assert.ok(project.entries.some(({ path: entryPath }) => entryPath === "package.json"));
  assert.ok(project.entries.some(({ path: entryPath }) => entryPath === "apps/client/package.json"));
  assert.ok(project.entries.some(({ path: entryPath }) => entryPath === "apps/api/package.json"));
  assert.ok(project.entries.some(({ path: entryPath }) => entryPath === "packages/contracts/package.json"));
  assert.ok(project.entries.some(({ path: entryPath }) => entryPath === "packages/core/package.json"));

  const designPath = jsonFile(root, "system-seed-design.json", design);
  const dryRun = cliCommand(installed.cli, root, ["seed", "--design", path.basename(designPath), "--dry-run"]);
  assert.deepEqual(dryRun.projection, project.entries, "installed CLI design preview must match installed public API projection");
  const seeded = await workspace.seedWorkspace(root, { design });
  assert.deepEqual(seeded.projection, project.entries, "installed workspace writer must materialize the installed public API projection");
  assert.deepEqual(seeded.projection, dryRun.projection, "CLI preview and workspace writer projections must agree");
  fs.rmSync(designPath);

  const manifest = readJson(path.join(root, "package.json"));
  assert.deepEqual([...manifest.workspaces].sort(), ["apps/*", "packages/*"]);
  assert.equal(fs.existsSync(path.join(root, "node_modules")), false, "seed must not install dependencies");
  const model = architecture.readRepositoryConfiguration(project.config);
  assert.equal(project.config.architectureVersion, 3, "system seed config must use canonical owner architecture v3");
  assert.ok(project.config.applications.api.architecture.modules.notes,
    "canonical system server config must declare units in the modules map");
  assert.ok(project.config.applications.client.architecture.features.notes,
    "canonical system client config must declare features in the features map");
  for (const id of ["api", "client"]) assert.equal(Object.hasOwn(project.config.applications[id], "units"), false,
    "canonical application config must omit private top-level units");
  const fixture = { name, root, design, model, project, manifest };
  record(`seed:${name}`, { apiVersion: design.apiVersion, entryCount: project.entries.length, cliAndWriterProjectionMatch: true });
  return fixture;
}

async function verifyDefaultProfile(installed) {
  const profileRoot = path.join(scratch, "default-profile-consumer");
  fs.mkdirSync(profileRoot, { recursive: true });
  const { architecture } = installed;
  const defaultDesign = architecture.createSystemSeedDesign();
  const expected = architecture.createSystemSeedProject(defaultDesign);
  const model = architecture.readRepositoryConfiguration(expected.config);
  const result = cliCommand(installed.cli, profileRoot, ["seed", "--profile", "full-system", "--dry-run"]);
  assert.deepEqual(result.projection, expected.entries, "full-system profile preview must equal the public default design projection");
  assert.equal(fs.existsSync(path.join(profileRoot, "package.json")), false, "profile dry-run must not materialize files");
  const rootManifestEntry = result.projection.find(({ path: entryPath }) => entryPath === "package.json");
  assert.ok(rootManifestEntry, "full-system projection must include its root manifest");
  const rootManifest = JSON.parse(rootManifestEntry.content);
  assert.match(rootManifest.name, /system/);
  assert.ok(rootManifest.scripts.dev, "full-system profile must include root dev orchestration");
  assert.ok(rootManifest.scripts.start, "full-system profile must include emitted API start");
  record("S093", { cliProfile: "full-system", defaultHttpOptions: model.applications.api.architecture.fastify.options,
    defaultTransport: model.applications.client.transport.mode, defaultStorage: model.applications.api.architecture.modules.notes.storage,
    entryCount: expected.entries.length });
}

function createCanonicalActiveSystemDesign(architectureApi) {
  const design = architectureApi.createSystemSeedDesign();
  const { architecture: api } = architectureApi.projectOwnerArchitecture("node-server", design.applications.api.architecture);
  const options = {
    ...api.fastify.options,
    cors: { origin: { env: "CORS_ORIGIN" }, credentials: false, rejectInvalidOrigin: true },
    rateLimit: { max: 250, timeWindowMs: 60_000 },
    helmet: true,
    multipart: { fileSize: 1_048_576, files: 1, fields: 10, parts: 11, fieldSize: 16_384, fieldNameSize: 100,
      throwFileSizeLimit: true },
    jwt: { secretEnv: "JWT_SECRET" },
    openapiExport: { artifact: "openapi.json" },
    openapiPublication: { route: "/openapi.json" },
  };
  const logging = { requests: true, redact: ["req.headers.authorization", "req.headers.cookie", "req.headers.x-api-key",
    "*.password", "*.token", "*.secret", "*.connectionString"] };
  return architectureApi.createSystemSeedDesign({
    modules: { ...api.modules, notes: { ...api.modules.notes, storage: "postgres" } },
    applications: { api: { architecture: { fastify: { options }, logging } }, client: { transport: { api: "api", mode: "cors" } } },
    exposeHeadRoutes: design.exposeHeadRoutes,
  });
}

function installWorkspace(fixture, installed) {
  const rootManifest = structuredClone(fixture.manifest);
  // Keep the seeded consumer manifest representative of a published consumer.
  // The current packages are installed from their packed artifacts directly
  // into node_modules below, without turning those local tarballs into invalid
  // workspace-link declarations in the repository being analyzed.
  const installManifest = structuredClone(rootManifest);
  delete installManifest.devDependencies["@monoatlas/analyzer"];
  delete installManifest.devDependencies["@monoatlas/cli"];
  jsonFile(fixture.root, "package.json", installManifest);
  const result = npmRun(fixture, ["install", ...(offline ? ["--offline"] : []), "--no-audit", "--no-fund"]);
  const toolInstall = npmRun(fixture, ["install", ...(offline ? ["--offline"] : []), "--no-audit", "--no-fund",
    "--no-save", "--no-package-lock", installed.analyzerTarball, installed.cliTarball]);
  const installedRequire = createRequire(path.join(fixture.root, "package.json"));
  assert.ok(installedRequire.resolve("@monoatlas/analyzer/architecture").startsWith(path.join(fixture.root, "node_modules")),
    "consumer analyzer must resolve from the installed analyzer tarball");
  assert.ok(fs.existsSync(path.join(fixture.root, "node_modules/@monoatlas/cli/bin/matlas.js")),
    "consumer CLI must resolve from the installed CLI tarball");
  // Restore the authored semver declarations after populating node_modules.
  // Their versions remain ordinary consumer declarations; the acceptance
  // harness only substitutes packed local tarballs because these packages are
  // not published to a registry in this pilot checkout.
  jsonFile(fixture.root, "package.json", rootManifest);
  const lock = readJson(path.join(fixture.root, "package-lock.json"));
  fixture.dependencies = {
    react: lock.packages?.["node_modules/react"]?.version,
    vite: lock.packages?.["node_modules/vite"]?.version,
    fastify: lock.packages?.["node_modules/fastify"]?.version,
    pg: lock.packages?.["node_modules/pg"]?.version,
  };
  assert.equal(fixture.dependencies.vite, installed.architecture.seedRuntimeCatalog["react-vite"].devDependencies.vite);
  evidence.versions.consumer = fixture.dependencies;
  record(`install:${fixture.name}`, { lockfile: "package-lock.json", dependencyVersions: fixture.dependencies,
    installedToolTarballs: ["analyzer", "cli"], outputTail: [...result.stdout.trim().split("\n").slice(-1),
      ...toolInstall.stdout.trim().split("\n").slice(-1)] });
}

function assertHttpOptionDependencies(fixture) {
  const api = readJson(path.join(fixture.root, "apps/api/package.json"));
  const allDependencies = { ...api.dependencies, ...api.devDependencies };
  const options = fixture.model.applications.api.architecture.fastify.options;
  for (const [id, packageName] of Object.entries(pluginPackages)) {
    const enabled = options[id] !== null && options[id] !== false;
    assert.equal(Object.hasOwn(allDependencies, packageName), enabled,
      `${fixture.name} ${id} HTTP option package presence should match its declared option`);
  }
  return allDependencies;
}

function runGeneratedSuite(fixture, suite, environment, minimumCases = 1) {
  const result = cliCommand(path.join(fixture.root, "node_modules/@monoatlas/cli/bin/matlas.js"), fixture.root,
    ["tests", "run", "--suite", suite, "--variant", "default"], [0], environment);
  assert.equal(result.status, "passed", `the generated ${suite} suite must run through the installed testing API`);
  const attempts = result.runs.flatMap(({ attempts }) => attempts);
  assert.ok(attempts.length >= minimumCases, `the generated ${suite} suite must execute its registered cases`);
  assert.ok(attempts.every(({ status }) => status === "passed"), `every generated ${suite} case must pass`);
  assert.ok(result.runs.every(({ inputsUnchanged }) => inputsUnchanged === true), "Test inputs must remain unchanged during execution");
  record(`testing-${suite}:${fixture.name}`, {
    suite, variant: "default", attempts: attempts.length,
    selectedFiles: result.runs.flatMap(({ discovery }) => discovery.selectedFiles),
    inputsUnchanged: true,
  });
}

function runBuildChecks(fixture, { postgresTest = false, environment = {} } = {}) {
  npmRun(fixture, ["run", "build"], { env: environment });
  if (fixture.model.applications.api.architecture.fastify.options.openapiExport) {
    const output = readJson(path.join(fixture.root, "apps/api/openapi.json"));
    assert.ok(output.paths?.["/api/v1/notes"]?.get, "the standard build must generate an OpenAPI document");
  }
  npmRun(fixture, ["test"], { env: environment });
  npmRun(fixture, ["run", "typecheck"], { env: environment });
  npmRun(fixture, ["run", "generate"], { env: environment });
  const contract = readJson(path.join(fixture.root, "packages/contracts/generated/contract-document.json"));
  assert.match(contract.sourceFingerprint, /^sha256:[a-f0-9]{64}$/);
  assert.equal(contract.version, "1.0.0");
  fixture.contractFingerprint = contract.sourceFingerprint;
  fixture.contractSourcePath = path.join(fixture.root, "packages/contracts/src/v1.ts");
  fixture.contractArtifactPath = path.join(fixture.root, "packages/contracts/generated/contract-document.json");
  assert.ok(fs.existsSync(fixture.contractSourcePath));
  if (postgresTest) npmRun(fixture, ["run", "test:postgres", "--workspace", "@example/api"], { env: environment });
  for (const suite of ["api-integration", "client-unit", "contracts-unit", "core-unit"]) {
    runGeneratedSuite(fixture, suite, environment, suite === "api-integration" ? 6 : 1);
  }
  record(`build:${fixture.name}`, {
    build: "passed", test: "passed", typecheck: "passed", generate: "passed",
    ...(postgresTest ? { postgresContract: "passed" } : {}), contractFingerprint: fixture.contractFingerprint,
  });
}

function verifyOpenApiExport(fixture) {
  assert.ok(fixture.model.applications.api.architecture.fastify.options.openapiExport);
  const rootManifest = readJson(path.join(fixture.root, "package.json"));
  const apiManifest = readJson(path.join(fixture.root, "apps/api/package.json"));
  assert.equal(rootManifest.scripts["openapi:export"], "npm run build:packages && npm run build --workspace @example/api");
  assert.equal(apiManifest.scripts.postbuild, "npm run openapi:export");
  assert.equal(apiManifest.scripts["openapi:export"], "node dist/src/scripts/export-openapi.js");
  const outputPath = path.join(fixture.root, "apps/api/openapi.json");
  const builtDocument = readJson(outputPath);
  fs.rmSync(outputPath);
  const result = npmRun(fixture, ["run", "openapi:export"]);
  assert.ok(fs.existsSync(outputPath), "the public export command must write apps/api/openapi.json");
  const document = readJson(outputPath);
  assert.deepEqual(document, builtDocument, "the build and standalone export must produce the same spec");
  assert.match(document.openapi, /^3\./);
  assert.ok(document.paths?.["/api/v1/notes"]?.get);
  assert.ok(document.paths?.["/api/v1/notes"]?.post);
  assert.equal(document.paths?.["/api/v1/notes"]?.head, undefined,
    "OpenAPI export must not invent an explicit HEAD operation for Fastify's automatic HEAD sibling");
  assert.doesNotMatch(result.stdout, /monoatlas-system-acceptance-jwt-secret-0001|private\.acceptance\.marker/);
  assert.doesNotMatch(JSON.stringify(document), /monoatlas-system-acceptance-jwt-secret-0001|private\.acceptance\.marker/);
  fs.rmSync(outputPath);
  record("S153", { command: "npm run build", regeneration: "npm run openapi:export", output: "apps/api/openapi.json", format: document.openapi,
    handlers: "built app initialized with in-memory repository", databaseAccess: false, automaticHead: "served by Fastify, omitted from OpenAPI" });
}

function cliAnalysis(installed, fixture, args = ["check"], acceptedStatuses = [0, 1], env = {}) {
  // Keep the installed analyzer's cache outside the consumer covered by read-only snapshots.
  const cache = path.join(scratch, "analysis-cache", path.basename(fixture.root));
  const command = run(process.execPath, [installed.cli, ...args, "--format", "json", "--full"], fixture.root, {
    acceptedStatuses, env: { ...env, MONOATLAS_ANALYSIS_CACHE: cache },
  });
  return parseCommandJson(command, `installed CLI ${args.join(" ")}`);
}

const systemRuleIds = ["API-008", "API-009", "ARTIFACT-001", "ENV-001", "ENV-002", "AUTH-001"];

function systemRuleEvidence(report, ruleId) {
  const records = (report.execution?.records ?? []).filter(({ ruleId: actual }) => actual === ruleId);
  const findings = (report.diagnostics ?? []).filter(({ ruleId: actual }) => actual === ruleId);
  const unknown = (report.unknown ?? []).filter((item) => item.rule === ruleId || item.ruleId === ruleId || item.ruleIds?.includes(ruleId));
  return {
    state: records.length ? "active" : "inactive",
    execution: records.map(({ status, scope }) => ({ status, coverage: scope?.coverage ?? null, description: scope?.description ?? null })),
    scopedUnknownCount: unknown.length,
    findings: findings.map(({ severity, location, message }) => ({ severity, path: diagnosticPath({ location }), message })),
  };
}

function expectedRuntimeUnknown(item, externalDependencies, fixture) {
  const sourcePath = item.path ?? item.file ?? "";
  const ruleIds = new Set([item.rule, item.ruleId, ...(item.ruleIds ?? [])].filter(Boolean));
  const capability = item.reason?.match(/Capability metadata for external package "([^"]+)" is not declared/);
  if (capability && ["BOUNDARY-045", "BOUNDARY-046"].some((ruleId) => ruleIds.has(ruleId)) &&
      externalDependencies.has(capability[1]) && /^apps\/(?:api|client)\//.test(sourcePath)) {
    return { category: "external-package-capability-metadata", package: capability[1], path: sourcePath };
  }
  if (sourcePath === "apps/api/src/modules/notes/composition/fastify-plugin.ts" &&
      item.reason === "unsupported-or-dynamic-composition-binding" && item.parameter === 0) {
    const line = fs.readFileSync(path.join(fixture.root, sourcePath), "utf8").split(/\r?\n/)[item.line - 1]?.trim();
    const bindings = new Map([
      ["createCreateNote", "apps/api/src/modules/notes/application/use-cases/create-note.ts#createCreateNote"],
      ["createListNotes", "apps/api/src/modules/notes/application/use-cases/list-notes.ts#createListNotes"],
    ]);
    const match = line?.match(/^(?:createNote|listNotes): (createCreateNote|createListNotes)\(repository\),$/);
    const target = match && bindings.get(match[1]);
    if (target && typeof item.targetId === "string" && item.targetId.endsWith(`::${target}`)) {
      return { category: "curried-notes-composition-binding", path: sourcePath, binding: match[1], parameter: 0 };
    }
  }
  if (sourcePath === "apps/api/src/modules/notes/presentation/http/notes-routes.ts" &&
      ["HTTP-002", "HTTP-005", "HTTP-006"].some((ruleId) => ruleIds.has(ruleId)) &&
      /(?:route (?:body|response) schema could not be resolved statically|(?:body|Fastify response) schema binding is unresolved)/.test(item.reason ?? "")) {
    return { category: "imported-contract-schema-resolution", path: sourcePath, ruleIds: [...ruleIds].filter((ruleId) => ruleId.startsWith("HTTP-")) };
  }
  if (sourcePath === "apps/api/src/modules/notes/infrastructure/adapters/postgres-notes-repository-adapter.ts" &&
      item.reason === "class-adapter-unsupported" && ["DatabaseUnavailableError", "SchemaVersionError"].includes(item.name)) {
    return { category: "postgres-adapter-error-class-boundary", path: sourcePath, name: item.name };
  }
  if (sourcePath === "apps/api/src/app/assembly/build-app.ts" &&
      item.reason === "A Fastify register target is dynamic or cannot be resolved." &&
      ruleIds.size > 0 && [...ruleIds].every((ruleId) => ["HTTP-007", "HTTP-008"].includes(ruleId)) &&
      Number.isInteger(item.line)) {
    const registrations = new Map([
      ["fastifyJwt", "@fastify/jwt"],
      ["fastifyCors", "@fastify/cors"],
      ["fastifyRateLimit", "@fastify/rate-limit"],
      ["fastifyHelmet", "@fastify/helmet"],
      ["fastifyMultipart", "@fastify/multipart"],
      ["fastifySwagger", "@fastify/swagger"],
    ]);
    const source = fs.readFileSync(path.join(fixture.root, sourcePath), "utf8");
    const line = source.split(/\r?\n/)[item.line - 1]?.trim();
    const match = line?.match(/^(?:await\s+)?(?:app|scope)\.register\(\s*(fastifyJwt|fastifyCors|fastifyRateLimit|fastifyHelmet|fastifyMultipart|fastifySwagger)\s*(?:,|\))/);
    const packageName = match && registrations.get(match[1]);
    if (match && packageName && externalDependencies.has(packageName) &&
        new RegExp(`^import\\s+${match[1]}\\s+from\\s+["']${packageName}["'];?$`, "m").test(source)) {
      return { category: "selected-external-fastify-registration", path: sourcePath, line: item.line, plugin: match[1], package: packageName };
    }
  }
  return null;
}

function assertPositiveAnalysis(report, label, fixture, { activeSystemRules = ["API-008", "API-009", "ARTIFACT-001", "ENV-002"] } = {}) {
  assert.deepEqual(report.errors, [], `${label} must have no analysis execution errors: ${JSON.stringify(report.errors)}`);
  const errorDiagnostics = (report.diagnostics ?? []).filter(({ severity }) => severity === "error");
  assert.deepEqual(errorDiagnostics, [], `${label} must have no error-severity diagnostics: ${JSON.stringify(errorDiagnostics)}`);
  assert.equal(report.summary?.errors ?? 0, 0, `${label} summary must report zero errors: ${JSON.stringify(report.summary)}`);
  assert.ok(["ok", "partial", "unknown"].includes(report.status), `${label} must report an observed analysis status: ${report.status}`);
  assert.equal(report.ok, report.status === "ok" || report.status === "partial", `${label} should preserve the CLI's actual ok/status result`);

  const externalDependencies = new Set();
  for (const relative of ["apps/api/package.json", "apps/client/package.json"]) {
    const manifest = readJson(path.join(fixture.root, relative));
    for (const section of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
      for (const dependency of Object.keys(manifest[section] ?? {})) externalDependencies.add(dependency);
    }
  }
  const unknownFacts = Array.isArray(report.unknown) ? report.unknown : [];
  const classifiedUnknowns = unknownFacts.map((item) => ({ item, classification: expectedRuntimeUnknown(item, externalDependencies, fixture) }));
  const unexpectedUnknowns = classifiedUnknowns.filter(({ classification }) => !classification).map(({ item }) => item);
  assert.deepEqual(unexpectedUnknowns, [], `${label} introduced unexpected unknown facts: ${JSON.stringify(unexpectedUnknowns)}`);

  const rules = Object.fromEntries(systemRuleIds.map((ruleId) => [ruleId, systemRuleEvidence(report, ruleId)]));
  for (const ruleId of activeSystemRules) {
    assert.ok(rules[ruleId].execution.length > 0, `${label} should execute ${ruleId}: ${JSON.stringify(rules[ruleId])}`);
  }
  for (const ruleId of systemRuleIds) {
    const rule = rules[ruleId];
    assert.ok(rule.execution.every(({ status }) => status === "completed"), `${label} ${ruleId} execution should complete: ${JSON.stringify(rule)}`);
    assert.equal(rule.scopedUnknownCount, 0, `${label} ${ruleId} should have no scoped unknown facts: ${JSON.stringify(rule)}`);
    assert.deepEqual(rule.findings, [], `${label} clean fixture should have no ${ruleId} findings: ${JSON.stringify(rule.findings)}`);
  }
  const unknownCategories = {};
  for (const { classification } of classifiedUnknowns) {
    unknownCategories[classification.category] = (unknownCategories[classification.category] ?? 0) + 1;
  }
  return {
    ok: report.ok,
    status: report.status,
    executionErrors: report.errors.length,
    errorDiagnostics: errorDiagnostics.length,
    summaryErrors: report.summary?.errors ?? null,
    unknownFacts: unknownFacts.length,
    unknownCategories,
    systemRules: rules,
  };
}

function diagnosticPath(diagnostic) {
  return diagnostic.location?.file ?? diagnostic.path ?? diagnostic.file ?? "";
}

function snapshotWorkspace(root) {
  const snapshot = {};
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === "node_modules") continue;
      const filename = path.join(directory, entry.name);
      const relative = path.relative(root, filename).split(path.sep).join("/");
      if (entry.isDirectory()) visit(filename);
      else if (entry.isSymbolicLink()) snapshot[relative] = { link: fs.readlinkSync(filename) };
      else if (entry.isFile()) {
        const stat = fs.statSync(filename);
        snapshot[relative] = { digest: sha256(fs.readFileSync(filename)), size: stat.size, modifiedAt: stat.mtimeMs };
      }
    }
  };
  visit(root);
  return Object.fromEntries(Object.entries(snapshot).sort(([left], [right]) => left.localeCompare(right)));
}

function readOnlySystemCheck(installed, fixture, label, { env = {}, args = ["check"] } = {}) {
  const before = snapshotWorkspace(fixture.root);
  const report = cliAnalysis(installed, fixture, args, [0, 1], env);
  assert.deepEqual(snapshotWorkspace(fixture.root), before, `${label} must not write to the consumer workspace`);
  assert.deepEqual(report.errors, [], `${label} must complete without analysis errors: ${JSON.stringify(report.errors)}`);
  return report;
}

function ruleFindings(report, ruleId) {
  return (report.diagnostics ?? []).filter(({ ruleId: diagnosticRule }) => diagnosticRule === ruleId);
}

function assertOneRuleFinding(report, ruleId, label) {
  const findings = ruleFindings(report, ruleId);
  assert.equal(findings.length, 1, `${label} should produce exactly one ${ruleId} finding: ${JSON.stringify(findings)}`);
  return findings[0];
}

function withRuleMutation(installed, fixture, {
  ruleId,
  relativePath,
  mutate,
  expectedSeverity = "error",
  evidenceId = `installed-rule-controls:${ruleId}`,
}) {
  const originalConfiguration = loadSeedConfiguration(installed.configuration, fixture.root);
  const sourcePath = path.join(fixture.root, relativePath);
  const sourceOriginal = fs.readFileSync(sourcePath, "utf8");
  try {
    fs.writeFileSync(sourcePath, mutate(sourceOriginal));
    const active = readOnlySystemCheck(installed, fixture, `${ruleId} static mutation`);
    const finding = assertOneRuleFinding(active, ruleId, `${ruleId} static mutation`);
    if (expectedSeverity) assert.equal(finding.severity, expectedSeverity);

    const config = structuredClone(originalConfiguration.authored);
    config.tooling.rules[ruleId] = {
      enabled: true,
      severity: "warning",
      options: {},
      exceptions: [],
    };
    writeSeedConfiguration(fixture.root, originalConfiguration, config);
    const warningReport = readOnlySystemCheck(installed, fixture, `${ruleId} warning control`);
    const warning = assertOneRuleFinding(warningReport, ruleId, `${ruleId} warning control`);
    assert.equal(warning.severity, "warning", `${ruleId} severity control must reach the installed analyzer`);

    config.tooling.rules[ruleId] = {
      enabled: false,
      severity: "error",
      options: {},
      exceptions: [],
    };
    writeSeedConfiguration(fixture.root, originalConfiguration, config);
    const disabledReport = readOnlySystemCheck(installed, fixture, `${ruleId} disabled control`);
    assert.deepEqual(ruleFindings(disabledReport, ruleId), [], `${ruleId} disabled control must suppress the finding`);

    config.tooling.rules[ruleId] = {
      enabled: true,
      severity: "error",
      options: {},
      exceptions: [relativePath],
    };
    writeSeedConfiguration(fixture.root, originalConfiguration, config);
    const exceptedReport = readOnlySystemCheck(installed, fixture, `${ruleId} exception control`);
    assert.deepEqual(ruleFindings(exceptedReport, ruleId), [], `${ruleId} matching path exception must suppress the finding`);
    record(evidenceId, {
      finding: expectedSeverity,
      severityOverride: warning.severity,
      disabled: "suppressed",
      pathException: relativePath,
      consumerWrites: false,
    });
  } finally {
    fs.writeFileSync(sourcePath, sourceOriginal);
    writeSeedConfiguration(fixture.root, originalConfiguration, originalConfiguration.authored);
  }
  const restored = readOnlySystemCheck(installed, fixture, `${ruleId} restored positive fixture`);
  assert.deepEqual(ruleFindings(restored, ruleId), [], `${ruleId} restored fixture should clear the controlled finding`);
}

function verifyBaseSystemRuleProbes(installed, fixture) {
  const route = "apps/api/src/modules/notes/presentation/http/notes-routes.ts";
  withRuleMutation(installed, fixture, {
    ruleId: "API-008",
    relativePath: route,
    mutate: (source) => {
      const marker = "export const registerNotesRoutes:";
      assert.ok(source.includes(marker), "route module should expose its notes route plugin");
      const canonicalBody = "body: createNoteBodySchema,";
      assert.equal(source.split(canonicalBody).length - 1, 1, "create-note route should have one canonical request schema binding");
      return source.replace(marker, [
        "const localCreateNoteBodySchema = { type: \"object\", additionalProperties: false, required: [\"title\"],",
        "  properties: { title: { type: \"string\", minLength: 1 }, tag: { anyOf: [{ type: \"string\" }, { type: \"null\" }] } } } as const;",
        marker,
      ].join("\n")).replace(canonicalBody, "body: localCreateNoteBodySchema,");
    },
  });

  withRuleMutation(installed, fixture, {
    ruleId: "API-008",
    relativePath: route,
    evidenceId: "installed-rule-controls:API-008-response-selector",
    mutate: (source) => {
      const marker = "export const registerNotesRoutes:";
      const selectedResponse = "200: notesResponseSchema,";
      const unselectedResponse = "500: errorSchema,";
      assert.equal(source.split(marker).length - 1, 1, "route module should expose one notes route plugin");
      assert.equal(source.split(selectedResponse).length - 1, 1, "GET should bind the canonical response schema at status 200");
      assert.equal(source.split(unselectedResponse).length - 1, 2, "GET and POST should each declare an error response at status 500");
      const localSchema = [
        "const localNotesResponseSchema = { type: \"array\", items: { type: \"object\", additionalProperties: false,",
        "  required: [\"id\", \"title\", \"createdAt\", \"tag\"], properties: { id: { type: \"string\" },",
        "    title: { type: \"string\" }, createdAt: { type: \"string\", format: \"date-time\" },",
        "    tag: { anyOf: [{ type: \"string\" }, { type: \"null\" }] } } } } as const;",
      ].join("\n");
      let mutated = source.replace(marker, `${localSchema}\n${marker}`)
        .replace(selectedResponse, "200: localNotesResponseSchema,");
      const first500 = mutated.indexOf(unselectedResponse);
      assert.notEqual(first500, -1, "GET should declare its status 500 response");
      mutated = `${mutated.slice(0, first500)}500: notesResponseSchema,${mutated.slice(first500 + unselectedResponse.length)}`;
      return mutated;
    },
  });

  const originalConfiguration = loadSeedConfiguration(installed.configuration, fixture.root);
  try {
    const config = structuredClone(originalConfiguration.authored);
    config.system.environment.keys.DATABASE_URL = {
      classification: "secret", browserExports: ["client"], browserUses: [],
    };
    writeSeedConfiguration(fixture.root, originalConfiguration, config);
    const report = readOnlySystemCheck(installed, fixture, "ENV-001 secret browser-export mutation");
    const finding = assertOneRuleFinding(report, "ENV-001", "DATABASE_URL browser-export mutation");
    assert.equal(finding.severity, "error");
    assert.match(finding.message, /DATABASE_URL/);
    record("installed-system-rule:ENV-001", { key: "DATABASE_URL", application: "client", deterministicSecretExportFinding: true, consumerWrites: false });
  } finally {
    writeSeedConfiguration(fixture.root, originalConfiguration, originalConfiguration.authored);
  }

  const clientSource = "apps/client/src/features/notes/ui/components/notes.tsx";
  const clientPath = path.join(fixture.root, clientSource);
  const sourceOriginal = fs.readFileSync(clientPath, "utf8");
  try {
    fs.writeFileSync(clientPath, `${sourceOriginal}\nvoid import.meta.env.VITE_UNDECLARED;\n`);
    const report = readOnlySystemCheck(installed, fixture, "ENV-002 undeclared browser environment mutation");
    const finding = assertOneRuleFinding(report, "ENV-002", "undeclared VITE_UNDECLARED browser use");
    assert.match(finding.message, /VITE_UNDECLARED/);
    assert.equal(diagnosticPath(finding), clientSource);
    record("installed-system-rule:ENV-002", { application: "client", key: "VITE_UNDECLARED", source: clientSource, consumerWrites: false });
  } finally {
    fs.writeFileSync(clientPath, sourceOriginal);
  }
}

function verifyAuthDeclarationRule(installed, fixture) {
  const originalConfiguration = loadSeedConfiguration(installed.configuration, fixture.root);
  try {
    const config = structuredClone(originalConfiguration.authored);
    assert.equal(config.system.authentication.applications.api.active, true, "AUTH-001 requires authentication to be active for the API");
    delete config.system.authentication.routes["create-note"];
    writeSeedConfiguration(fixture.root, originalConfiguration, config);
    const report = readOnlySystemCheck(installed, fixture, "AUTH-001 missing route access declaration");
    const finding = assertOneRuleFinding(report, "AUTH-001", "create-note missing access declaration");
    assert.match(finding.message, /POST \/api\/v1\/notes/);
    record("installed-system-rule:AUTH-001", { operation: "create-note", authenticationActive: true, missingAccessDeclarationFinding: true, consumerWrites: false });
  } finally {
    writeSeedConfiguration(fixture.root, originalConfiguration, originalConfiguration.authored);
  }
  const restored = readOnlySystemCheck(installed, fixture, "AUTH-001 restored positive fixture");
  assert.deepEqual(ruleFindings(restored, "AUTH-001"), [], "restored authenticated route declaration should clear AUTH-001");
}

function verifyContractArtifactDrift(installed, fixture) {
  const before = fs.readFileSync(fixture.contractSourcePath, "utf8");
  const altered = before.replace('"minLength": 1', '"minLength": 2');
  assert.notEqual(altered, before, "contract source must have the generated minimum-length schema to mutate for drift acceptance");
  fs.writeFileSync(fixture.contractSourcePath, altered);
  try {
    const report = cliAnalysis(installed, fixture);
    assert.deepEqual(report.errors, [], `installed analyzer reported execution errors during artifact drift check: ${JSON.stringify(report.errors)}`);
    const drift = (report.diagnostics ?? []).filter(({ ruleId }) => ruleId === "ARTIFACT-001");
    assert.ok(drift.length > 0, `installed analyzer must report ARTIFACT-001 after a source edit without generation: ${JSON.stringify(report.diagnostics)}`);
    assert.ok(drift.some((diagnostic) => diagnosticPath(diagnostic).includes("packages/contracts/generated/contract-document.json")),
      `ARTIFACT-001 must point at the stale generated contract artifact: ${JSON.stringify(drift)}`);
    record("S099", { ruleId: "ARTIFACT-001", output: "packages/contracts/generated/contract-document.json", sourceEditWithoutGeneration: true });
  } finally {
    fs.writeFileSync(fixture.contractSourcePath, before);
  }
  const repaired = cliAnalysis(installed, fixture);
  assert.deepEqual(repaired.errors, []);
  assert.ok(!(repaired.diagnostics ?? []).some(({ ruleId }) => ruleId === "ARTIFACT-001"), "restored source must clear the artifact drift diagnostic");
}

function verifyContractVersionMigration(installed, fixture) {
  const originalConfiguration = loadSeedConfiguration(installed.configuration, fixture.root);
  const manifestPath = path.join(fixture.root, "packages/contracts/package.json");
  const v2Path = path.join(fixture.root, "packages/contracts/src/v2.ts");
  const consumerSources = [
    "apps/client/src/features/notes/application/use-cases/notes-api.types.ts",
    "apps/client/src/features/notes/infrastructure/api/notes-http.ts",
    "apps/client/src/features/notes/infrastructure/api/notes-request.ts",
    "apps/client/src/features/notes/ui/components/notes.tsx",
  ].map((relative) => path.join(fixture.root, relative));
  const originals = new Map([manifestPath, ...consumerSources]
    .map((filename) => [filename, fs.readFileSync(filename, "utf8")]));
  const config = structuredClone(originalConfiguration.authored);
  const manifest = JSON.parse(originals.get(manifestPath));
  const v1 = config.system.contracts["notes-v1"];
  assert.ok(v1, "generated system must declare the supported notes v1 contract");
  const v2 = structuredClone(v1);
  v2.publicEntry = "./v2";
  v2.version = "2.0.0";
  for (const schema of Object.values(v2.schemas)) schema.source = "packages/contracts/src/v2.ts";
  config.system.contracts["notes-v2"] = v2;
  config.packages.contracts.architecture.decisions.contract.entries["./v2"] = {
    source: "src/v2.ts", capabilities: ["browser", "node"], kind: "runtime",
  };
  manifest.exports["./v2"] = { types: "./dist/v2.d.ts", import: "./dist/v2.js" };
  writeSeedConfiguration(fixture.root, originalConfiguration, config);
  jsonFile(fixture.root, "packages/contracts/package.json", manifest);
  write(fixture.root, "packages/contracts/src/v2.ts", 'export * from "./v1.js";\n');
  for (const filename of consumerSources) {
    const current = fs.readFileSync(filename, "utf8");
    assert.ok(current.includes("@example/contracts/v1"), `${path.relative(fixture.root, filename)} should consume the v1 public subpath`);
  }
  try {
    // Package-contract validation checks concrete export targets, so compile
    // the temporary v2 entry before asking the installed analyzer to inspect it.
    npmRun(fixture, ["run", "build:packages"]);
    const supported = cliAnalysis(installed, fixture);
    assert.deepEqual(supported.errors, [], "simultaneously declared contract versions must remain analyzable");
    assert.ok(!(supported.diagnostics ?? []).some(({ ruleId }) => ruleId === "API-009"),
      "the existing v1 consumer must remain compatible while v2 is added");
    record("S100", { compatibleVersions: ["1.0.0", "2.0.0"], existingConsumerPreserved: "notes-v1" });

    config.system.consumers.client.version = "2.0.0";
    writeSeedConfiguration(fixture.root, originalConfiguration, config);
    const incompatible = cliAnalysis(installed, fixture);
    const compatibilityFindings = (incompatible.diagnostics ?? []).filter(({ ruleId }) => ruleId === "API-009");
    assert.equal(compatibilityFindings.length, 1,
      `declaring v2 against the v1 contract must report exactly one API-009 finding: ${JSON.stringify(compatibilityFindings)}`);

    config.system.consumers.client.contract = "notes-v2";
    config.system.consumers.client.publicEntry = "./v2";
    writeSeedConfiguration(fixture.root, originalConfiguration, config);
    for (const filename of consumerSources) {
      const source = fs.readFileSync(filename, "utf8");
      fs.writeFileSync(filename, source.replaceAll("@example/contracts/v1", "@example/contracts/v2"));
    }
    npmRun(fixture, ["run", "build:packages"]);
    npmRun(fixture, ["run", "typecheck", "--workspace", "@example/client"]);
    const migrated = cliAnalysis(installed, fixture);
    assert.deepEqual(migrated.errors, [], "an explicitly migrated v2 consumer must remain analyzable");
    assert.ok(!(migrated.diagnostics ?? []).some(({ ruleId }) => ruleId === "API-009"),
      `explicit public-entry and import migration must clear API-009: ${JSON.stringify(migrated.diagnostics)}`);
  } finally {
    writeSeedConfiguration(fixture.root, originalConfiguration, originalConfiguration.authored);
    for (const [filename, contents] of originals) fs.writeFileSync(filename, contents);
    fs.rmSync(v2Path, { force: true });
    for (const suffix of [".js", ".d.ts", ".js.map", ".d.ts.map"]) {
      fs.rmSync(path.join(fixture.root, "packages/contracts/dist", `v2${suffix}`), { force: true });
    }
  }
  const restored = cliAnalysis(installed, fixture);
  assert.deepEqual(restored.errors, []);
  assert.ok(!(restored.diagnostics ?? []).some(({ ruleId }) => ruleId === "API-009"),
    "restoring the v1 consumer fixture should clear the compatibility mutation");
}

function verifyRequiredContractTypecheck(fixture) {
  const source = fs.readFileSync(fixture.contractSourcePath, "utf8");
  const declaration = "export const createNoteBodySchema =";
  const declarationStart = source.indexOf(declaration);
  assert.ok(declarationStart >= 0, "contract source should export the shared create-note schema");
  const objectStart = source.indexOf("{", declarationStart + declaration.length);
  assert.ok(objectStart >= 0, "create-note schema should serialize as a TypeScript object");
  let depth = 0;
  let inString = false;
  let escaped = false;
  let objectEnd = -1;
  for (let index = objectStart; index < source.length; index += 1) {
    const character = source[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') inString = true;
    else if (character === "{") depth += 1;
    else if (character === "}" && --depth === 0) { objectEnd = index + 1; break; }
  }
  assert.ok(objectEnd > objectStart, "create-note schema object should be balanced");
  const schema = JSON.parse(source.slice(objectStart, objectEnd));
  assert.deepEqual(schema.required, ["title"], "title should be the only required create-note field before mutation");
  schema.properties.priority = { type: "string" };
  schema.required.push("priority");
  const altered = `${source.slice(0, objectStart)}${JSON.stringify(schema, null, 2)}${source.slice(objectEnd)}`;
  fs.writeFileSync(fixture.contractSourcePath, altered);
  try {
    const result = run(npm, ["run", "typecheck"], fixture.root, { acceptedStatuses: [0, 1, 2], timeoutMs: 600_000 });
    assert.notEqual(result.status, 0, "adding a required shared request field must fail the installed client/API typecheck until consumers are updated");
    assert.match(`${result.stdout}\n${result.stderr}`, /priority|TS\d{4}/, "the controlled contract mismatch should be visible in typecheck output");
    record("S096", { changedRequiredField: "priority", typecheck: "failed-as-expected", outputMentionsConsumerMismatch: true });
  } finally {
    fs.writeFileSync(fixture.contractSourcePath, source);
  }
  npmRun(fixture, ["run", "typecheck"]);
}

async function verifyCoreSemanticDrift(fixture) {
  const corePath = path.join(fixture.root, "packages/core/src/index.ts");
  const original = fs.readFileSync(corePath, "utf8");
  const altered = original.replace("return title.trim();", "return title;");
  assert.notEqual(altered, original, "shared core should contain the known title-trimming behavior to mutate");
  fs.writeFileSync(corePath, altered);
  let child;
  try {
    npmRun(fixture, ["run", "build:packages"]);
    npmRun(fixture, ["run", "build", "--workspace", "@example/api"]);
    npmRun(fixture, ["run", "typecheck"]);

    const port = await availablePort();
    const origin = `http://127.0.0.1:${port}`;
    child = startProcess(npm, ["run", "start"], fixture.root,
      { HOST: "127.0.0.1", PORT: String(port) }, { detached: true });
    await waitForHttp(child, `${origin}/health`);
    const response = await fetch(`${origin}/api/v1/notes`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "  S097 trim behavior  " }),
    });
    assert.equal(response.status, 201);
    const note = await response.json();
    let expectedBehaviorFailed = false;
    try {
      assert.equal(note.title, "S097 trim behavior");
    } catch (error) {
      expectedBehaviorFailed = error?.code === "ERR_ASSERTION";
    }
    assert.ok(expectedBehaviorFailed, "a semantic change with unchanged types must fail the known runtime trimming expectation");
    assert.equal(note.title, "  S097 trim behavior  ", "the controlled implementation mutation must reach the emitted API runtime");
    record("S097", { typecheckAfterSemanticMutation: "passed", runtimeBehaviorExpectation: "failed-as-expected",
      emittedApiObservedMutation: true, knownBehavior: "trim title" });
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) await stopProcess(child, "SIGTERM", 20_000, { processGroup: true });
    fs.writeFileSync(corePath, original);
  }
  npmRun(fixture, ["run", "build:packages"]);
  npmRun(fixture, ["run", "build", "--workspace", "@example/api"]);
}

async function verifyContractEnumRuntime(fixture) {
  const sourcePath = fixture.contractSourcePath;
  const original = fs.readFileSync(sourcePath, "utf8");
  const marker = '"type": "string",\n          "maxLength": 40';
  assert.equal(original.split(marker).length - 1, 1, "create-note tag schema should contain one bounded string branch");
  const mutated = original.replace(marker, '"type": "string",\n          "enum": ["priority", "normal"],\n          "maxLength": 40');
  fs.writeFileSync(sourcePath, mutated);
  let child;
  let result;
  try {
    npmRun(fixture, ["run", "build:packages"]);
    npmRun(fixture, ["run", "build", "--workspace", "@example/api"]);
    const port = await availablePort();
    const origin = `http://127.0.0.1:${port}`;
    child = startProcess(npm, ["run", "start"], fixture.root,
      { HOST: "127.0.0.1", PORT: String(port) }, { detached: true });
    await waitForHttp(child, `${origin}/health`);
    const accepted = await fetch(`${origin}/api/v1/notes`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "S098 enum accepted", tag: "priority" }), signal: AbortSignal.timeout(5_000),
    });
    const acceptedDto = await accepted.json();
    assert.equal(accepted.status, 201, `declared enum value should be accepted: ${JSON.stringify(acceptedDto)}`);
    assert.equal(acceptedDto.tag, "priority");
    const rejected = await fetch(`${origin}/api/v1/notes`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "S098 enum rejected", tag: "unexpected" }), signal: AbortSignal.timeout(5_000),
    });
    const rejectedDto = await rejected.json();
    assert.equal(rejected.status, 400, `undeclared enum value should be rejected: ${JSON.stringify(rejectedDto)}`);
    assert.equal(rejectedDto.code, "INVALID_REQUEST");
    result = { acceptedValue: "priority", acceptedStatus: accepted.status,
      rejectedValue: "unexpected", rejectedStatus: rejected.status, rejectionCode: rejectedDto.code };
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) {
      await stopProcess(child, "SIGTERM", 20_000, { processGroup: true });
    }
    fs.writeFileSync(sourcePath, original);
    npmRun(fixture, ["run", "build:packages"]);
    npmRun(fixture, ["run", "build", "--workspace", "@example/api"]);
  }
  return result;
}

function makeJwt(secret, { sub, tenantId, exp = Math.floor(Date.now() / 1000) + 3_600 }) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const input = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub, tenantId, exp })}`;
  const signature = createHmac("sha256", secret).update(input).digest("base64url");
  return `${input}.${signature}`;
}

function assertNoteDto(note, { title, tag }) {
  assert.deepEqual(Object.keys(note).sort(), ["createdAt", "id", "tag", "title"]);
  assert.equal(note.title, title);
  assert.equal(note.tag, tag);
  assert.equal(typeof note.id, "string");
  assert.ok(note.id.length > 0, "note id must be present");
  assert.equal(typeof note.createdAt, "string");
  assert.ok(Number.isFinite(Date.parse(note.createdAt)), "createdAt must round-trip as an ISO date string");
  assert.equal(new Date(note.createdAt).toISOString(), note.createdAt);
}

async function browserRequest(page, url, { method = "GET", body, headers = {} } = {}) {
  return page.evaluate(async ({ requestUrl, requestMethod, requestBody, requestHeaders }) => {
    const response = await fetch(requestUrl, {
      method: requestMethod,
      headers: requestHeaders,
      ...(requestBody === undefined ? {} : { body: JSON.stringify(requestBody) }),
    });
    const text = await response.text();
    let payload;
    try { payload = text ? JSON.parse(text) : null; } catch { payload = text; }
    return {
      status: response.status,
      headers: Object.fromEntries(response.headers.entries()),
      payload,
      text,
    };
  }, { requestUrl: url, requestMethod: method, requestBody: body, requestHeaders: headers });
}

async function startDev(fixture, { httpMode, apiPort, clientPort, jwtSecret, databaseUrl } = {}) {
  const apiOrigin = `http://127.0.0.1:${apiPort}`;
  const clientOrigin = `http://127.0.0.1:${clientPort}`;
  const env = {
    HOST: "127.0.0.1",
    PORT: String(apiPort),
    CLIENT_PORT: String(clientPort),
    API_PROXY_TARGET: apiOrigin,
    CHOKIDAR_USEPOLLING: "true",
    CHOKIDAR_INTERVAL: "300",
    ...(httpMode === "cors" ? { CORS_ORIGIN: clientOrigin, VITE_API_URL: apiOrigin } : { VITE_API_URL: "" }),
    ...(jwtSecret ? { JWT_SECRET: jwtSecret } : {}),
    ...(databaseUrl ? { DATABASE_URL: databaseUrl } : {}),
  };
  const child = startProcess(npm, ["run", "dev"], fixture.root, env, { detached: true });
  await Promise.all([
    waitForHttp(child, `${apiOrigin}/health`),
    waitForHttp(child, clientOrigin),
  ]);
  return { child, apiOrigin, clientOrigin, apiPort, clientPort, env };
}

async function verifyBrowserNotes(fixture, server, { authToken, apiUrl, expectedTitleCase = false } = {}) {
  const { chromium } = createRequire(path.join(repository, "package.json"))("playwright");
  const browserInstance = await chromium.launch({ headless: true });
  browser = browserInstance;
  const context = await browserInstance.newContext();
  const page = await context.newPage();
  const pageErrors = [];
  const failedRequests = [];
  const noteRequests = [];
  const noteResponses = [];
  const noteResponseReads = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("requestfailed", (request) => failedRequests.push({ url: request.url(), error: request.failure()?.errorText }));
  page.on("request", (request) => { if (request.url().includes("/api/v1/notes")) noteRequests.push(request.url()); });
  page.on("response", (response) => {
    if (!response.url().includes("/api/v1/notes")) return;
    const entry = { method: response.request().method(), url: response.url(), status: response.status() };
    noteResponses.push(entry);
    noteResponseReads.push(response.text().then((text) => { entry.body = text; }).catch((error) => {
      entry.bodyUnavailable = error.message;
    }));
  });
  try {
    const response = await page.goto(server.clientOrigin, { waitUntil: "networkidle" });
    assert.equal(response?.status(), 200, "Vite must serve the installed consumer application");
    const titleInput = page.getByLabel("Title");
    await titleInput.first().waitFor({ state: "visible", timeout: 15_000 });
    assert.equal(await titleInput.count(), 1, "notes form needs an accessible Title label");
    assert.equal(await page.getByRole("button", { name: "Add note" }).count(), 1);
    if (authToken) {
      assert.equal(await page.getByLabel("Access token").count(), 1, "auth-enabled client must expose an Access token label");
      await page.getByLabel("Access token").fill(authToken);
    } else {
      assert.equal(await page.getByLabel("Access token").count(), 0, "auth-disabled client must not expose token configuration");
    }
    await titleInput.fill("S093 browser note");
    const tagInput = page.getByLabel(/tag/i);
    const hasTagInput = await tagInput.count() > 0;
    if (hasTagInput) await tagInput.fill("browser");
    await page.getByRole("button", { name: "Add note" }).click();
    try {
      await page.getByText("S093 browser note", { exact: true }).waitFor({ state: "visible", timeout: 15_000 });
    } catch (error) {
      await Promise.allSettled(noteResponseReads);
      const browserFailure = {
        alerts: await page.locator('[role="alert"]').allTextContents().catch(() => []),
        bodyText: await page.locator("body").innerText().catch(() => "<unavailable>"),
        pageErrors,
        failedRequests,
        noteResponses,
        devStdout: server.child.stdoutText.slice(-4_000),
        devStderr: server.child.stderrText.slice(-4_000),
      };
      throw new Error(`${error.message}\nS093 browser diagnostics: ${JSON.stringify(browserFailure)}`, { cause: error });
    }

    const list = await browserRequest(page, apiUrl, { headers: authToken ? { authorization: `Bearer ${authToken}` } : {} });
    assert.equal(list.status, 200);
    assert.ok(Array.isArray(list.payload), "GET /api/v1/notes must return a notes collection DTO array");
    const visible = list.payload.find(({ title }) => title === (expectedTitleCase ? "S093 BROWSER NOTE" : "S093 browser note"));
    assert.ok(visible, `created browser note must be present in API response ${JSON.stringify(list.payload)}`);
    assertNoteDto(visible, { title: expectedTitleCase ? "S093 BROWSER NOTE" : "S093 browser note", tag: hasTagInput ? "browser" : null });

    const invalid = await browserRequest(page, apiUrl, {
      method: "POST",
      headers: { "content-type": "application/json", ...(authToken ? { authorization: `Bearer ${authToken}` } : {}) },
      body: { title: "invalid additional property", extra: "must not enter DTO" },
    });
    assert.equal(invalid.status, 400);
    assert.deepEqual(Object.keys(invalid.payload).sort(), ["code", "message"]);
    assert.equal(invalid.payload.code, "INVALID_REQUEST");
    assert.doesNotMatch(invalid.text, /stack|password|DATABASE_URL|JWT_SECRET/);
    assert.ok(noteRequests.length >= 2, "the actual browser must call the versioned notes API");
    if (server.httpMode === "proxy") assert.ok(noteRequests.every((url) => new URL(url).origin === server.clientOrigin), "proxy mode browser requests must use the Vite origin");
    else assert.ok(noteRequests.every((url) => new URL(url).origin === server.apiOrigin), "CORS mode browser requests must use the explicit API origin");
    assert.deepEqual(pageErrors, [], `browser page errors: ${JSON.stringify(pageErrors)}`);
    assert.deepEqual(failedRequests, [], `unexpected browser request failures: ${JSON.stringify(failedRequests)}`);
    return { page, context, noteRequests, dto: visible, hasTagInput };
  } catch (error) {
    await context.close();
    await browserInstance.close();
    browser = null;
    throw error;
  }
}

async function verifyIdempotencyAndTenantIsolation(page, apiUrl, { tokens = null } = {}) {
  const headersFor = (token, key) => ({
    "content-type": "application/json",
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...(key ? { "idempotency-key": key } : {}),
  });
  const replayKey = `system-acceptance-${randomBytes(8).toString("hex")}`;
  const first = await browserRequest(page, apiUrl, {
    method: "POST", headers: headersFor(tokens?.first, replayKey), body: { title: "S145 idempotent note" },
  });
  assert.equal(first.status, 201);
  const replay = await browserRequest(page, apiUrl, {
    method: "POST", headers: headersFor(tokens?.first, replayKey), body: { title: "S145 idempotent note" },
  });
  assert.equal(replay.status, 200);
  assert.deepEqual(replay.payload, first.payload, "idempotency replay must return the original DTO without a second effect");
  const conflictingReplay = await browserRequest(page, apiUrl, {
    method: "POST", headers: headersFor(tokens?.first, replayKey), body: { title: "different replay body" },
  });
  assert.equal(conflictingReplay.status, 409);
  assert.equal(conflictingReplay.payload.code, "IDEMPOTENCY_CONFLICT");
  const all = await browserRequest(page, apiUrl, { headers: headersFor(tokens?.first) });
  assert.equal(all.payload.filter(({ id }) => id === first.payload.id).length, 1);
  record("S145", { repeatedRequest: "same tenant, key, and body", firstStatus: first.status, replayStatus: replay.status,
    changedBodyReplayStatus: conflictingReplay.status, duplicateEffect: false });

  if (tokens?.second) {
    const [firstTenant, secondTenant] = await Promise.all([
      browserRequest(page, apiUrl, {
      method: "POST", headers: { ...headersFor(tokens.first), "x-tenant-id": "spoofed-tenant" },
      body: { title: "S146 north tenant note" },
      }),
      browserRequest(page, apiUrl, {
      method: "POST", headers: headersFor(tokens.second), body: { title: "S146 south tenant note" },
      }),
    ]);
    assert.equal(firstTenant.status, 201);
    assert.equal(secondTenant.status, 201);
    const [north, south] = await Promise.all([
      browserRequest(page, apiUrl, { headers: headersFor(tokens.first) }),
      browserRequest(page, apiUrl, { headers: headersFor(tokens.second) }),
    ]);
    assert.ok(north.payload.some(({ title }) => title === "S146 north tenant note"));
    assert.ok(!north.payload.some(({ title }) => title === "S146 south tenant note"), "auth tenant comes from signed claim, not a spoofable header");
    assert.ok(south.payload.some(({ title }) => title === "S146 south tenant note"));
    assert.ok(!south.payload.some(({ title }) => title === "S146 north tenant note"), "parallel tenant request must not see another tenant's notes");
  }
}

async function startPostgres() {
  const explicitBin = process.env.MONOATLAS_POSTGRES_BIN;
  const candidates = explicitBin ? [explicitBin] : ["/usr/lib/postgresql/18/bin", "/usr/lib/postgresql/16/bin"];
  const bin = candidates.find((candidate) => fs.existsSync(path.join(candidate, "initdb")) && fs.existsSync(path.join(candidate, "pg_ctl")));
  assert.ok(bin, `real PostgreSQL is required for R6 acceptance; install PostgreSQL 18 or 16, or set MONOATLAS_POSTGRES_BIN to its bin directory (checked: ${candidates.join(", ")})`);
  const data = path.join(scratch, "postgres-data");
  const log = path.join(scratch, "postgres.log");
  const port = await availablePort();
  const currentUser = os.userInfo().username;
  run(path.join(bin, "initdb"), ["-D", data, "--no-locale", "--encoding=UTF8", "-A", "trust", "-U", currentUser], scratch);
  const postgresState = { bin, data, log, port, currentUser, running: false, databaseName: "monoatlas_system_acceptance" };
  postgres = postgresState;
  const start = () => {
    run(path.join(bin, "pg_ctl"), ["-D", data, "-l", log, "-o", `-h 127.0.0.1 -p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories='' -c fsync=off -c synchronous_commit=off -c full_page_writes=off`, "-w", "start"], scratch);
    postgresState.running = true;
  };
  start();
  run(path.join(bin, "createdb"), ["-h", "127.0.0.1", "-p", String(port), "-U", currentUser, postgresState.databaseName], scratch);
  postgresState.databaseUrl = `postgresql://${encodeURIComponent(currentUser)}@127.0.0.1:${port}/${postgresState.databaseName}`;
  evidence.versions.postgres = run(path.join(bin, "postgres"), ["--version"], scratch).stdout.trim();
  return postgresState;
}

function postgresEnv(cluster, overrides = {}) {
  return { DATABASE_URL: cluster.databaseUrl, ...overrides };
}

function stopPostgres(cluster) {
  if (!cluster?.running) return;
  run(path.join(cluster.bin, "pg_ctl"), ["-D", cluster.data, "-m", "fast", "-w", "stop"], scratch);
  cluster.running = false;
}

function restartPostgres(cluster) {
  run(path.join(cluster.bin, "pg_ctl"), ["-D", cluster.data, "-l", cluster.log,
    "-o", `-h 127.0.0.1 -p ${cluster.port} -c listen_addresses=127.0.0.1 -c unix_socket_directories='' -c fsync=off -c synchronous_commit=off -c full_page_writes=off`, "-w", "start"], scratch);
  cluster.running = true;
}

function postgresUrl(cluster, databaseName) {
  return `postgresql://${encodeURIComponent(cluster.currentUser)}@127.0.0.1:${cluster.port}/${databaseName}`;
}

function postgresQuery(cluster, databaseName, sql) {
  return run(path.join(cluster.bin, "psql"), ["-X", "-A", "-t", "-v", "ON_ERROR_STOP=1",
    "-h", "127.0.0.1", "-p", String(cluster.port), "-U", cluster.currentUser,
    "-d", databaseName, "-c", sql], scratch).stdout.trim();
}

function verifyPostgresResourceProbes(fixture, cluster) {
  const probe = write(fixture.root, "system-acceptance/postgres-resource-probes.mjs", String.raw`
    import assert from "node:assert/strict";
    import { randomUUID } from "node:crypto";
    import { createRequire } from "node:module";
    import { setTimeout as delay } from "node:timers/promises";

    import { createPostgresNotesRepository } from "../apps/api/dist/src/modules/notes/infrastructure/adapters/postgres-notes-repository-adapter.js";
    import {
      PersistenceUnavailableError,
      RequestAbortedError,
    } from "../apps/api/dist/src/modules/notes/index.js";

    const connectionString = process.env.DATABASE_URL;
    assert.ok(connectionString, "DATABASE_URL must point to the acceptance-owned isolated database");
    const requireApi = createRequire(new URL("../apps/api/package.json", import.meta.url));
    const { Pool } = requireApi("pg");

    async function verifyPoolExhaustion() {
      const tenantId = "pool-" + randomUUID();
      let releaseBarrier;
      const barrier = new Promise((resolve) => { releaseBarrier = resolve; });
      let entered = 0;
      let resolveEntered;
      const allEntered = new Promise((resolve) => { resolveEntered = resolve; });
      const repository = createPostgresNotesRepository({
        connectionString,
        beforeCommit: async () => {
          entered += 1;
          if (entered === 10) resolveEntered();
          await barrier;
        },
      });
      const creates = Array.from({ length: 10 }, (_, index) => repository.create({
        tenantId,
        title: "held " + index,
        tag: null,
        requestKey: null,
        signal: new AbortController().signal,
      }));
      let overflow;
      try {
        let entryTimer;
        const entryResult = await Promise.race([
          allEntered.then(() => true),
          new Promise((resolve) => { entryTimer = setTimeout(() => resolve(false), 5000); }),
        ]);
        clearTimeout(entryTimer);
        assert.equal(entryResult, true, "expected 10 concurrent clients in beforeCommit; entered=" + entered);
        const heldClients = entered;
        assert.equal(heldClients, 10);

        const startedAt = Date.now();
        overflow = repository.listByTenant(tenantId, new AbortController().signal);
        let overflowTimer;
        const outcome = await Promise.race([
          overflow.then((value) => ({ value }), (error) => ({ error })),
          new Promise((resolve) => { overflowTimer = setTimeout(() => resolve({ timedOut: true }), 3000); }),
        ]);
        clearTimeout(overflowTimer);
        assert.ok(outcome.error instanceof PersistenceUnavailableError,
          "pool exhaustion should become PersistenceUnavailableError within 3 seconds: " + JSON.stringify(outcome));
        const elapsedMs = Date.now() - startedAt;
        assert.ok(elapsedMs < 3000, "pool exhaustion should fail within 3 seconds; elapsed=" + elapsedMs + "ms");

        releaseBarrier();
        const created = await Promise.all(creates);
        assert.ok(created.every(({ replayed }) => replayed === false));
        assert.equal((await repository.listByTenant(tenantId, new AbortController().signal)).length, 10);
        await repository.create({
          tenantId,
          title: "after pool recovery",
          tag: null,
          requestKey: null,
          signal: new AbortController().signal,
        });
        assert.equal((await repository.listByTenant(tenantId, new AbortController().signal)).length, 11);
        return { maxClients: 10, heldClients, overflow: "PersistenceUnavailableError", elapsedMs, recovered: true,
          totalCreates: created.length + 1, totalNotesAfterRecovery: 11 };
      } finally {
        releaseBarrier();
        await Promise.allSettled([...creates, ...(overflow ? [overflow] : [])]);
        await repository.close();
      }
    }

    async function verifyQueryAbort() {
      const tenantId = "abort-" + randomUUID();
      const title = "aborted while waiting on a locked notes table";
      const blockerPool = new Pool({ connectionString, max: 1, application_name: "monoatlas-system-acceptance-lock" });
      const blocker = await blockerPool.connect();
      const monitorPool = new Pool({ connectionString, max: 1, application_name: "monoatlas-system-acceptance-monitor" });
      const repository = createPostgresNotesRepository({ connectionString });
      const controller = new AbortController();
      let blockerInTransaction = false;
      let operation;
      try {
        await blocker.query("BEGIN");
        blockerInTransaction = true;
        await blocker.query("LOCK TABLE notes IN ACCESS EXCLUSIVE MODE");
        operation = repository.create({ tenantId, title, tag: null, requestKey: null, signal: controller.signal });

        const deadline = Date.now() + 800;
        const activitySql = [
          "SELECT count(*)::int AS waiting",
          "FROM pg_stat_activity",
          "WHERE application_name = 'example-api'",
          "AND datname = current_database()",
          "AND state = 'active'",
          "AND wait_event_type = 'Lock'",
          "AND query LIKE 'INSERT INTO notes%'",
        ].join(" ");
        let blocked = false;
        while (Date.now() < deadline) {
          const active = await monitorPool.query(activitySql);
          if (active.rows[0]?.waiting > 0) { blocked = true; break; }
          await delay(15);
        }
        assert.equal(blocked, true, "adapter INSERT must be observed waiting on the real PostgreSQL table lock");

        const abortStartedAt = Date.now();
        controller.abort();
        let abortTimer;
        const outcome = await Promise.race([
          operation.then((value) => ({ value }), (error) => ({ error })),
          new Promise((resolve) => { abortTimer = setTimeout(() => resolve({ timedOut: true }), 2500); }),
        ]);
        clearTimeout(abortTimer);
        assert.ok(outcome.error instanceof RequestAbortedError,
          "aborting an active locked INSERT should promptly produce RequestAbortedError: " + JSON.stringify(outcome));
        const abortElapsedMs = Date.now() - abortStartedAt;
        assert.ok(abortElapsedMs < 2500, "active query cancellation must resolve promptly; elapsed=" + abortElapsedMs + "ms");

        await blocker.query("ROLLBACK");
        blockerInTransaction = false;
        assert.deepEqual(await repository.listByTenant(tenantId, new AbortController().signal), [],
          "the cancelled transaction must not persist its note");
        const recovered = await repository.create({
          tenantId,
          title: "after query abort recovery",
          tag: null,
          requestKey: null,
          signal: new AbortController().signal,
        });
        assert.equal(recovered.replayed, false);
        assert.equal((await repository.listByTenant(tenantId, new AbortController().signal)).length, 1);
        return { abortedDuring: "active INSERT blocked on AccessExclusive table lock", error: "RequestAbortedError",
          abortElapsedMs, uncommittedNoteRemoved: true, recovered: true };
      } finally {
        controller.abort();
        if (blockerInTransaction) await blocker.query("ROLLBACK").catch(() => undefined);
        if (operation) await Promise.allSettled([operation]);
        await repository.close();
        blocker.release();
        await monitorPool.end();
        await blockerPool.end();
      }
    }

    const pool = await verifyPoolExhaustion();
    const abort = await verifyQueryAbort();
    process.stdout.write(JSON.stringify({ pool, abort }));
  `);
  const result = run(process.execPath, [probe], fixture.root, { env: { DATABASE_URL: cluster.databaseUrl }, timeoutMs: 30_000 });
  const payload = parseCommandJson(result, "installed PostgreSQL pool and abort probes");
  assert.equal(payload.pool.overflow, "PersistenceUnavailableError");
  assert.equal(payload.pool.recovered, true);
  assert.equal(payload.abort.error, "RequestAbortedError");
  assert.equal(payload.abort.uncommittedNoteRemoved, true);
  assert.equal(payload.abort.recovered, true);
  record("S143", { ...payload.pool, boundedFailure: true, typedFailure: true });
  return payload;
}

async function verifyPostgresHttpAbort(fixture, server, cluster, jwtSecret) {
  const probe = write(fixture.root, "system-acceptance/postgres-http-abort.mjs", String.raw`
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import http from "node:http";
import { setTimeout as delay } from "node:timers/promises";

const requireApi = createRequire(new URL("../apps/api/package.json", import.meta.url));
const { Pool } = requireApi("pg");
const connectionString = process.env.DATABASE_URL;
const apiOrigin = process.env.API_ORIGIN;
const authorization = process.env.AUTHORIZATION_TOKEN;
const origin = process.env.CORS_ORIGIN;
assert.ok(connectionString && apiOrigin && authorization && origin);

const blockerPool = new Pool({ connectionString, max: 1, application_name: "monoatlas-system-acceptance-http-lock" });
const blocker = await blockerPool.connect();
const monitorPool = new Pool({ connectionString, max: 1, application_name: "monoatlas-system-acceptance-http-monitor" });
const tenantId = "s144-http-abort-tenant";
const title = "S144 HTTP cancelled note " + randomUUID();
const recoveryTitle = "S144 HTTP recovery note " + randomUUID();
const headers = { authorization: "Bearer " + authorization, origin, "content-type": "application/json" };
const body = JSON.stringify({ title });
let inTransaction = false;
let request;
let pending;
try {
  await blocker.query("BEGIN");
  inTransaction = true;
  await blocker.query("LOCK TABLE notes IN ACCESS EXCLUSIVE MODE");
  const requestUrl = new URL("/api/v1/notes", apiOrigin);
  request = http.request(requestUrl, { method: "POST", headers: { ...headers, "content-length": Buffer.byteLength(body) } });
  pending = new Promise((resolve) => {
    request.once("response", (response) => {
      let responseBody = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { responseBody += chunk; });
      response.once("end", () => resolve({ status: response.statusCode, body: responseBody }));
    });
    request.once("error", (error) => resolve({ error }));
  });
  request.end(body);

  const activeInsertSql = [
    "SELECT count(*)::int AS active",
    "FROM pg_stat_activity",
    "WHERE application_name = 'example-api'",
    "AND datname = current_database()",
    "AND state = 'active'",
    "AND query LIKE 'INSERT INTO notes%'",
  ].join(" ");
  const blockedDeadline = Date.now() + 5000;
  let observedBlockedInsert = false;
  while (Date.now() < blockedDeadline) {
    const result = await monitorPool.query(activeInsertSql);
    if (result.rows[0]?.active > 0) { observedBlockedInsert = true; break; }
    await delay(20);
  }
  assert.equal(observedBlockedInsert, true, "the HTTP request must reach a real PostgreSQL INSERT waiting on the table lock");

  const abortStartedAt = performance.now();
  request.destroy();
  const clientOutcome = await Promise.race([
    pending,
    delay(750).then(() => ({ timedOut: true })),
  ]);
  assert.ok(clientOutcome.error,
    "destroying the HTTP client socket should surface a connection error: " + JSON.stringify(clientOutcome));

  let serverQueryStopped = false;
  const cancellationDeadline = Date.now() + 800;
  while (Date.now() < cancellationDeadline) {
    const result = await monitorPool.query(activeInsertSql);
    if (result.rows[0]?.active === 0) { serverQueryStopped = true; break; }
    await delay(20);
  }
  const abortElapsedMs = performance.now() - abortStartedAt;
  assert.equal(serverQueryStopped, true, "the disconnected HTTP request must cancel its active server-side INSERT before releasing the lock");
  assert.ok(abortElapsedMs < 800, "HTTP socket destruction should cancel the blocked query before the production 1s lock timeout; elapsed=" + abortElapsedMs + "ms");

  await blocker.query("ROLLBACK");
  inTransaction = false;
  const persisted = await blocker.query("SELECT count(*)::int AS count FROM notes WHERE tenant_id = $1 AND title = $2", [tenantId, title]);
  assert.equal(persisted.rows[0]?.count, 0, "the aborted HTTP request must not commit its note");

  const recovered = await fetch(apiOrigin + "/api/v1/notes", {
    method: "POST", headers, body: JSON.stringify({ title: recoveryTitle }),
  });
  assert.equal(recovered.status, 201, "the running API should recover after request cancellation");
  const recoveredDto = await recovered.json();
  assert.equal(recoveredDto.title, recoveryTitle);
  process.stdout.write(JSON.stringify({ scope: "http-client-to-fastify-to-postgres", blockedInsertObserved: true, clientAbort: true,
    serverQueryCancelledBeforeUnlock: true, abortElapsedMs, uncommittedNoteRemoved: true, apiRecovered: true }));
} finally {
  request?.destroy();
  if (inTransaction) await blocker.query("ROLLBACK").catch(() => undefined);
  if (pending) await Promise.race([pending, delay(3000)]);
  blocker.release();
  await monitorPool.end();
  await blockerPool.end();
}
`);
  const token = makeJwt(jwtSecret, { sub: "s144-http-abort", tenantId: "s144-http-abort-tenant" });
  const result = run(process.execPath, [probe], fixture.root, {
    timeoutMs: 30_000,
    env: { DATABASE_URL: cluster.databaseUrl, API_ORIGIN: server.apiOrigin, CORS_ORIGIN: server.clientOrigin,
      AUTHORIZATION_TOKEN: token },
  });
  const payload = parseCommandJson(result, "installed API HTTP/PostgreSQL abort probe");
  assert.equal(payload.serverQueryCancelledBeforeUnlock, true);
  assert.equal(payload.uncommittedNoteRemoved, true);
  assert.equal(payload.apiRecovered, true);
  return payload;
}

async function verifyReadinessAndExplicitMigration(installed, fixture, cluster, baseEnv) {
  const databaseName = "monoatlas_system_readiness_acceptance";
  run(path.join(cluster.bin, "createdb"), ["-h", "127.0.0.1", "-p", String(cluster.port), "-U", cluster.currentUser, databaseName], scratch);
  const databaseUrl = postgresUrl(cluster, databaseName);
  const env = { ...baseEnv, DATABASE_URL: databaseUrl, CORS_ORIGIN: "http://127.0.0.1:65535" };
  assert.equal(postgresQuery(cluster, databaseName,
    "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'"), "0");
  const previousDatabaseUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = databaseUrl;
  try {
    const { architecture } = installed;
    const workspace = await import(pathToFileURL(installed.workspaceEntry).href);
    const beforeDesign = architecture.createSystemSeedDesign();
    const proposedDesign = fixture.design;
    const preview = architecture.createSystemSeedProject(proposedDesign);
    assert.equal(preview.apiVersion, "monoatlas.seed-project/v1");
    const integrationPlan = architecture.createSystemIntegrationPlan(beforeDesign, proposedDesign);
    assert.equal(integrationPlan.execution, "not-run");
    assert.equal(integrationPlan.status, "requires-work");
    assert.ok(integrationPlan.operations.length > 0);
    const seedRoot = path.join(scratch, "consumers", "no-db-seed-probe");
    fs.mkdirSync(seedRoot, { recursive: true });
    const seeded = await workspace.seedWorkspace(seedRoot, { design: proposedDesign });
    assert.ok(seeded.projection.some(({ path: entryPath }) => entryPath === "apps/api/package.json"));
    const repositoryReport = cliAnalysis(installed, fixture, ["repo"], [0, 1], env);
    assert.deepEqual(repositoryReport.errors, [], "installed MonoAtlas repository analysis should not need or mutate the database");
    const cliSeedRoot = path.join(scratch, "consumers", "no-db-cli-preview");
    fs.mkdirSync(cliSeedRoot, { recursive: true });
    const seedPreview = cliCommand(installed.cli, cliSeedRoot,
      ["seed", "--profile", "full-system", "--dry-run"], [0], env);
    assert.ok(Array.isArray(seedPreview.projection), "full-system seed planning should remain a preview operation");
    assert.deepEqual(fs.readdirSync(cliSeedRoot), [], "full-system seed dry-run must not write consumer files");
  } finally {
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabaseUrl;
  }
  assert.equal(postgresQuery(cluster, databaseName,
    "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'"), "0",
  "system seed/design, integration planning and repository analysis must not migrate the isolated database");
  const apiPort = await availablePort();
  const origin = `http://127.0.0.1:${apiPort}`;
  const child = startProcess(npm, ["run", "start"], fixture.root,
    { ...env, HOST: "127.0.0.1", PORT: String(apiPort) }, { detached: true });
  try {
    const health = await waitForHttp(child, `${origin}/health`);
    assert.equal(health.status, 200, "an unmigrated PostgreSQL database should not prevent the process from serving liveness");
    const notReady = await fetch(`${origin}/ready`);
    const notReadyBody = await notReady.json();
    assert.equal(notReady.status, 503, "readiness must fail while the explicit migration has not run");
    assert.equal(notReadyBody.code, "DEPENDENCY_UNAVAILABLE");
    assert.equal(postgresQuery(cluster, databaseName,
      "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'"), "0",
    "starting the emitted API must not create database tables");

    npmRun(fixture, ["run", "migrate", "--workspace", "@example/api"], { env });
    assert.ok(Number(postgresQuery(cluster, databaseName,
      "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'")) > 0,
    "the explicit migration command should create the schema");
    assert.equal(postgresQuery(cluster, databaseName,
      "SELECT version FROM monoatlas_schema_version WHERE singleton = true"), "1");
    const ready = await fetch(`${origin}/ready`);
    assert.equal(ready.status, 200);
    assert.deepEqual(await ready.json(), { status: "ready" });

    postgresQuery(cluster, databaseName,
      "UPDATE monoatlas_schema_version SET version = 2 WHERE singleton = true");
    const mismatch = await fetch(`${origin}/ready`);
    const mismatchBody = await mismatch.json();
    assert.equal(mismatch.status, 503, "readiness must reject an unsupported schema version");
    assert.deepEqual(Object.keys(mismatchBody).sort(), ["code", "message"]);
    assert.equal(mismatchBody.code, "DEPENDENCY_UNAVAILABLE");
    postgresQuery(cluster, databaseName,
      "UPDATE monoatlas_schema_version SET version = 1 WHERE singleton = true");
    record("S151", { healthBeforeMigration: 200, readyBeforeMigration: 503, startupCreatedTables: false,
      explicitMigration: "npm run migrate --workspace @example/api", readyAfterMigration: 200, schemaVersionMismatch: 503 });
  } finally {
    if (child.exitCode === null && child.signalCode === null) await stopProcess(child, "SIGTERM", 20_000, { processGroup: true });
    run(path.join(cluster.bin, "dropdb"), ["-h", "127.0.0.1", "-p", String(cluster.port), "-U", cluster.currentUser, databaseName], scratch);
  }
}

async function runMultipartProbe(fixture, env) {
  const probe = write(fixture.root, "system-acceptance/multipart-probe.mjs", String.raw`
import assert from "node:assert/strict";
import { buildApp } from "@example/api";

const app = buildApp();
app.post("/__acceptance/multipart", async (request) => {
  const part = await request.file();
  return { fieldname: part.fieldname, filename: part.filename, mimetype: part.mimetype, text: (await part.toBuffer()).toString("utf8") };
});
await app.ready();
const boundary = "system-acceptance-boundary";
const body = [
  "--" + boundary,
  'Content-Disposition: form-data; name="attachment"; filename="note.txt"',
  "Content-Type: text/plain",
  "",
  "multipart runtime probe",
  "--" + boundary + "--",
  "",
].join("\r\n");
try {
  const response = await app.inject({ method: "POST", url: "/__acceptance/multipart", headers: { "content-type": "multipart/form-data; boundary=" + boundary }, payload: body });
  assert.equal(response.statusCode, 200, response.body);
  assert.deepEqual(response.json(), { fieldname: "attachment", filename: "note.txt", mimetype: "text/plain", text: "multipart runtime probe" });
  process.stdout.write("SYSTEM_ACCEPTANCE_MULTIPART_RESULT=" + JSON.stringify({ status: response.statusCode, parsed: response.json() }) + "\n");
} finally {
  await app.close();
}
`);
  const result = run(process.execPath, [probe], fixture.root, { env });
  const summaryLine = result.stdout.split("\n").find((line) => line.startsWith("SYSTEM_ACCEPTANCE_MULTIPART_RESULT="));
  assert.ok(summaryLine, `multipart probe should emit a framed result line; stdout=${result.stdout}`);
  const summary = JSON.parse(summaryLine.slice("SYSTEM_ACCEPTANCE_MULTIPART_RESULT=".length));
  record("S103", { multipart: "registered and parsed through real Fastify app", probeStatus: summary.status });
}

async function runLoggerRedactionProbe(fixture, env, secret) {
  const token = makeJwt(secret, { sub: "log-probe", tenantId: "log-probe-tenant" });
  const probe = write(fixture.root, "system-acceptance/logger-redaction-probe.mjs", String.raw`
import assert from "node:assert/strict";
import { buildApp } from "@example/api";

const app = buildApp({
  logger: {
    serializers: {
      req(request) { return { method: request.method, url: request.url, headers: request.headers }; },
    },
  },
});
app.post("/__acceptance/redaction", async (request) => {
  request.log.info({ credentials: {
    password: process.env.ACCEPTANCE_SECRET,
    token: process.env.ACCEPTANCE_SECRET,
    secret: process.env.ACCEPTANCE_SECRET,
    connectionString: process.env.ACCEPTANCE_DATABASE_URL,
  } }, "acceptance credential redaction probe");
  throw new Error("internal acceptance detail must not reach output");
});
await app.ready();
try {
  const response = await app.inject({
    method: "POST", url: "/__acceptance/redaction",
    headers: { authorization: "Bearer " + process.env.ACCEPTANCE_TOKEN, cookie: "session=" + process.env.ACCEPTANCE_SECRET, "x-api-key": process.env.ACCEPTANCE_SECRET },
    payload: { password: process.env.ACCEPTANCE_SECRET, token: process.env.ACCEPTANCE_SECRET, secret: process.env.ACCEPTANCE_SECRET },
  });
  assert.equal(response.statusCode, 500);
  assert.deepEqual(Object.keys(response.json()).sort(), ["code", "message"]);
  assert.equal(response.json().code, "INTERNAL_ERROR");
  process.stdout.write(JSON.stringify({ status: response.statusCode, body: response.json() }));
} finally {
  await app.close();
}
`);
  const result = run(process.execPath, [probe], fixture.root, {
    env: { ...env, ACCEPTANCE_SECRET: secret, ACCEPTANCE_TOKEN: token,
      ACCEPTANCE_DATABASE_URL: "postgresql://logger-probe.invalid/private-marker" },
  });
  const output = `${result.stdout}\n${result.stderr}`;
  for (const value of [secret, token, "postgresql://logger-probe.invalid/private-marker", "internal acceptance detail"]) {
    assert.ok(!output.includes(value), `logger/error output leaked sensitive marker ${value === secret ? "secret" : value === token ? "token" : value.startsWith("postgresql:") ? "connection string" : "internal error"}`);
  }
  const logRecords = output.split("\n").flatMap((line) => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
  const requestRecord = logRecords.find(({ req }) => req?.url === "/__acceptance/redaction");
  assert.ok(requestRecord, "request serializer should expose the selected headers in a structured request log");
  assert.equal(requestRecord.req.headers.authorization, "[Redacted]");
  assert.equal(requestRecord.req.headers.cookie, "[Redacted]");
  assert.equal(requestRecord.req.headers["x-api-key"], "[Redacted]");
  const credentialRecord = logRecords.find(({ msg }) => msg === "acceptance credential redaction probe");
  assert.ok(credentialRecord, "structured credential log should be emitted");
  assert.deepEqual(credentialRecord.credentials, {
    password: "[Redacted]", token: "[Redacted]", secret: "[Redacted]", connectionString: "[Redacted]",
  });
  record("S148", { sanitizedResponse: true, redactedLogHeadersAndFields: true, inspectedRequestHeaders: true,
    inspectedStructuredFields: ["password", "token", "secret", "connectionString"], rawErrorMessageAbsent: true });
}

async function runCorsBrowserProbe(browserInstance, server, authToken, secret) {
  const context = await browserInstance.newContext();
  const page = await context.newPage();
  const mainFrameNavigations = [];
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) mainFrameNavigations.push(frame.url());
  });
  await waitForHttp(server.child, server.clientOrigin);
  let response;
  try {
    response = await page.goto(server.clientOrigin, { waitUntil: "networkidle" });
  } catch (error) {
    if (!String(error?.message).includes("ERR_CONNECTION_REFUSED")) throw error;
    await waitForHttp(server.child, server.clientOrigin);
    try {
      response = await page.goto(server.clientOrigin, { waitUntil: "networkidle" });
    } catch (retryError) {
      throw new Error(`${retryError.message}\nCORS dev process code=${server.child.exitCode} signal=${server.child.signalCode}\nstdout:\n${server.child.stdoutText}\nstderr:\n${server.child.stderrText}`, { cause: retryError });
    }
  }
  assert.equal(response?.status(), 200);
  await page.getByLabel("Title").waitFor({ state: "visible", timeout: 15_000 });
  const missing = await browserRequest(page, `${server.apiOrigin}/api/v1/notes`);
  assert.equal(missing.status, 401, "auth-enabled routes must reject missing JWT in a real browser request");
  assert.deepEqual(Object.keys(missing.payload).sort(), ["code", "message"]);
  assert.equal(missing.payload.code, "UNAUTHORIZED");
  assert.doesNotMatch(missing.text, /stack|DATABASE_URL|JWT_SECRET/);

  const malformed = await browserRequest(page, `${server.apiOrigin}/api/v1/notes`, { headers: { authorization: "Bearer invalid" } });
  assert.equal(malformed.status, 401);
  assert.equal(malformed.payload.code, "UNAUTHORIZED");
  const validToken = makeJwt(secret, { sub: "acceptance-user", tenantId: "acceptance-north" });
  const list = await browserRequest(page, `${server.apiOrigin}/api/v1/notes`, { headers: { authorization: `Bearer ${validToken}` } });
  assert.equal(list.status, 200);
  const serverHeaders = await fetch(`${server.apiOrigin}/api/v1/notes`, {
    headers: { origin: server.clientOrigin, authorization: `Bearer ${validToken}` },
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(serverHeaders.status, 200);
  assert.equal(serverHeaders.headers.get("access-control-allow-origin"), server.clientOrigin);
  assert.notEqual(serverHeaders.headers.get("access-control-allow-credentials"), "true");
  assert.equal(serverHeaders.headers.get("x-content-type-options"), "nosniff");
  assert.ok([...serverHeaders.headers.keys()].some((name) => /ratelimit/i.test(name)),
    "enabled rate-limit plugin must emit a runtime rate header");

  assert.equal(await page.getByLabel("Access token").count(), 1, "auth-enabled client must expose a usable token input");
  assert.equal(await page.getByLabel("Title").count(), 1);
  await page.getByLabel("Access token").fill(validToken);
  await page.getByLabel("Title").fill("S103 authenticated browser note");
  const tagInput = page.getByLabel(/tag/i);
  if (await tagInput.count()) await tagInput.fill("browser-auth");
  await page.getByRole("button", { name: "Add note" }).click();
  await page.getByText("S103 authenticated browser note", { exact: true }).waitFor({ state: "visible", timeout: 15_000 });

  const openapi = await browserRequest(page, `${server.apiOrigin}/openapi.json`);
  assert.equal(openapi.status, 200);
  assert.ok(openapi.payload.paths?.["/api/v1/notes"]?.get);
  assert.ok(openapi.payload.paths?.["/api/v1/notes"]?.post);
  const foreignContext = await browserInstance.newContext();
  const foreignPage = await foreignContext.newPage();
  const otherOriginServer = http.createServer((_request, response_) => {
    response_.writeHead(200, { "content-type": "text/html" });
    response_.end("<!doctype html><title>foreign origin</title><p>foreign acceptance origin</p>");
  });
  await new Promise((resolve, reject) => {
    otherOriginServer.once("error", reject);
    otherOriginServer.listen(0, "127.0.0.1", resolve);
  });
  const foreignPort = otherOriginServer.address().port;
  try {
    await foreignPage.goto(`http://127.0.0.1:${foreignPort}`, { waitUntil: "domcontentloaded" });
    const denied = await foreignPage.evaluate(async (url) => {
      try {
        const result = await fetch(url, { mode: "cors" });
        return { accessible: true, status: result.status };
      } catch (error) {
        return { accessible: false, error: error.name };
      }
    }, `${server.apiOrigin}/api/v1/notes`);
    assert.deepEqual(denied, { accessible: false, error: "TypeError" }, "browser must enforce the configured single CORS origin");
  } finally {
    await foreignContext.close();
    await new Promise((resolve, reject) => otherOriginServer.close((error) => error ? reject(error) : resolve()));
  }
  record("S101", { proxy: "passed in memory profile", cors: "passed in separate browser/API origins", allowedOrigin: server.clientOrigin,
    credentials: false, foreignOriginDenied: true, mainFrameNavigations });
  record("S103", { authMissing: 401, authMalformed: 401, authValid: 200, routeData: "JWT tenant claim" });
  return { page, context, validToken };
}

async function verifyAuthRateAndStorage(fixture, page, server, { secret, validToken } = {}) {
  const secondToken = makeJwt(secret, { sub: "south-user", tenantId: "acceptance-south" });
  await verifyIdempotencyAndTenantIsolation(page, `${server.apiOrigin}/api/v1/notes`, { tokens: { first: validToken, second: secondToken } });
  const clientContext = await verifyBrowserTokenChangeIsolation(page, server, { firstToken: validToken, secondToken });
  record("S146", { tenants: 2, parallelContextsIsolated: true, spoofedTenantHeaderIgnored: true, clientContext });
  const rateToken = makeJwt(secret, { sub: "rate-user", tenantId: "rate-tenant" });
  const rateLimit = fixture.model.applications.api.architecture.fastify.options.rateLimit;
  let rateLimited = null;
  for (let index = 0; index <= rateLimit.max; index += 1) {
    const result = await browserRequest(page, `${server.apiOrigin}/api/v1/notes`, { headers: { authorization: `Bearer ${rateToken}` } });
    if (result.status === 429) { rateLimited = result; break; }
    assert.equal(result.status, 200, `unexpected rate-probe status ${result.status}`);
  }
  assert.ok(rateLimited, "enabled rate limit must return 429 after its configured request budget");
  assert.equal(rateLimited.payload.code, "RATE_LIMITED");
  record("http-options:rateLimit", { enabled: true, status: rateLimited.status, budget: rateLimited.headers["x-ratelimit-limit"] ?? rateLimited.headers["ratelimit-limit"] ?? "reported by plugin" });
}

async function verifyBrowserTokenChangeIsolation(page, server, { firstToken, secondToken } = {}) {
  const within = (promise, timeoutMs, label) => {
    let timeout;
    const bounded = new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error(label)), timeoutMs);
      timeout.unref?.();
    });
    return Promise.race([promise, bounded]).finally(() => clearTimeout(timeout));
  };
  const title = `S146 held first-tenant response ${randomBytes(6).toString("hex")}`;
  const notesUrl = `${server.apiOrigin}/api/v1/notes`;
  let releaseResponse;
  const responseBarrier = new Promise((resolve) => { releaseResponse = resolve; });
  let markHeld;
  const heldResponse = new Promise((resolve) => { markHeld = resolve; });
  let markSettled;
  const routeSettled = new Promise((resolve) => { markSettled = resolve; });
  let routeOutcome = null;
  let matched = false;
  const routeHandler = async (route) => {
    const request = route.request();
    if (request.method() !== "POST" || request.postData()?.includes(title) !== true) {
      await route.continue();
      return;
    }

    matched = true;
    try {
      const upstream = await route.fetch();
      let payload;
      try { payload = await upstream.json(); } catch { payload = null; }
      markHeld({ status: upstream.status(), payload });
      await responseBarrier;
      try {
        await route.fulfill({ response: upstream });
        routeOutcome = { fulfilled: true };
      } catch (error) {
        // The client may abort its fetch when the selected tenant changes.
        routeOutcome = { fulfilled: false, reason: error instanceof Error ? error.message : String(error) };
      }
    } catch (error) {
      routeOutcome = { fetchError: error instanceof Error ? error.message : String(error) };
      markHeld({ error: routeOutcome.fetchError });
    } finally {
      markSettled(routeOutcome);
    }
  };

  await page.route(notesUrl, routeHandler);
  try {
    assert.equal(await page.getByLabel("Access token").inputValue(), firstToken,
      "the browser starts in the first tenant's authenticated context");
    await page.getByLabel("Title").fill(title);
    await page.getByRole("button", { name: "Add note" }).click();
    const persistedResponse = await within(heldResponse, 10_000, "the intercepted create did not reach the API within 10 seconds");
    assert.equal(persistedResponse.error, undefined, `the intercepted POST reached the API: ${persistedResponse.error ?? ""}`);
    assert.equal(persistedResponse.status, 201, "the intercepted first-tenant note must persist before its response is held");
    assert.equal(persistedResponse.payload?.title, title);
    assert.equal(matched, true);

    const secondTenantListPromise = page.waitForResponse((response) => {
      const request = response.request();
      return response.url() === notesUrl && request.method() === "GET" &&
        request.headers().authorization === `Bearer ${secondToken}`;
    }, { timeout: 10_000 });
    await page.getByLabel("Access token").fill(secondToken);
    const secondTenantResponse = await secondTenantListPromise;
    assert.equal(secondTenantResponse.status(), 200);
    const secondTenantPayload = await secondTenantResponse.json();
    assert.ok(Array.isArray(secondTenantPayload));
    assert.ok(!secondTenantPayload.some(({ title: noteTitle }) => noteTitle === title),
      "the second tenant's refreshed list must not contain the first tenant's note");
    assert.equal(await page.getByText(title, { exact: true }).count(), 0,
      "the first tenant's create response is still held while the second tenant is active");

    releaseResponse();
    const settledOutcome = await within(routeSettled, 5_000, "the held browser response did not settle within 5 seconds");
    assert.equal(settledOutcome?.fetchError, undefined, `the API request persisted before release: ${settledOutcome?.fetchError ?? ""}`);
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await page.waitForTimeout(50);
      assert.equal(await page.getByText(title, { exact: true }).count(), 0,
        "a late response from the old tenant must never enter the new tenant's rendered list");
    }

    const [firstTenantList, secondTenantList] = await Promise.all([
      browserRequest(page, notesUrl, { headers: { authorization: `Bearer ${firstToken}` } }),
      browserRequest(page, notesUrl, { headers: { authorization: `Bearer ${secondToken}` } }),
    ]);
    assert.equal(firstTenantList.status, 200);
    assert.equal(secondTenantList.status, 200);
    assert.ok(firstTenantList.payload.some(({ title: noteTitle }) => noteTitle === title),
      "the held POST is durable for the original signed tenant");
    assert.ok(!secondTenantList.payload.some(({ title: noteTitle }) => noteTitle === title),
      "the second tenant's API list remains isolated after the late response is released");
    return { heldStatus: persistedResponse.status, tenantChangedBeforeRelease: true,
      staleResponseRendered: false, originalTenantRetainedNote: true, secondTenantExcludedNote: true,
      routeFulfillmentAfterClientChange: settledOutcome.fulfilled };
  } finally {
    releaseResponse();
    await Promise.race([routeSettled, new Promise((resolve) => setTimeout(resolve, 1_000))]);
    await page.unroute(notesUrl, routeHandler);
  }
}

async function verifyCoreWatch(fixture, server, page, apiUrl) {
  const coreSource = path.join(fixture.root, "packages/core/src/index.ts");
  const coreOutput = path.join(fixture.root, "packages/core/dist/index.js");
  const before = fs.readFileSync(coreSource, "utf8");
  assert.match(before, /normalizeTitle/);
  const changed = before.replace("return title.trim();", "return title.trim().toUpperCase();");
  assert.notEqual(changed, before, "shared core package should have the expected normalizeTitle implementation");
  fs.writeFileSync(coreSource, changed);
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline && !fs.readFileSync(coreOutput, "utf8").includes("toUpperCase")) {
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  try {
    assert.match(fs.readFileSync(coreOutput, "utf8"), /toUpperCase\(\)/, "dev package watcher must emit the changed shared core package");
    const deadline = Date.now() + 45_000;
    let direct = null;
    let directError = null;
    let attempt = 0;
    while (Date.now() < deadline) {
      attempt += 1;
      const title = `  S094 api watch note ${attempt}  `;
      try {
        const candidate = await browserRequest(page, apiUrl, {
          method: "POST", headers: { "content-type": "application/json" }, body: { title },
        });
        if (candidate.status === 201 && candidate.payload.title === title.trim().toUpperCase()) {
          direct = candidate;
          break;
        }
      } catch (error) {
        directError = error;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    assert.ok(direct, `running API must observe the new shared core output before the bounded deadline${directError ? `: ${directError.message}` : ""}`);
    await page.reload({ waitUntil: "networkidle" });
    await page.getByLabel("Title").fill("  S093 browser watch note  ");
    const tag = page.getByLabel(/tag/i);
    if (await tag.count()) await tag.fill("");
    await page.getByRole("button", { name: "Add note" }).click();
    await page.getByText("S093 BROWSER WATCH NOTE", { exact: true }).waitFor({ state: "visible", timeout: 20_000 });
    record("S104", { sharedPackage: "@example/core", changedExport: "normalizeTitle", apiObservedRebuiltOutput: true, browserObservedRebuiltOutput: true });
  } finally {
    fs.writeFileSync(coreSource, before);
  }
}

async function verifyStartProcess(fixture) {
  const apiPort = await availablePort();
  const clientPort = await availablePort();
  const apiUrl = `http://127.0.0.1:${apiPort}`;
  const child = startProcess(npm, ["run", "start"], fixture.root, { HOST: "127.0.0.1", PORT: String(apiPort) }, { detached: true });
  try {
    const health = await waitForHttp(child, `${apiUrl}/health`);
    assert.equal(health.status, 200);
    const response = await fetch(`${apiUrl}/api/v1/notes`);
    assert.equal(response.status, 200);
    assert.ok(Array.isArray(await response.json()));
    await assertHttpUnavailable(`http://127.0.0.1:${clientPort}`, 500);
    const closed = await stopProcess(child, "SIGTERM", 20_000, { processGroup: true });
    assert.ok(closed.code === 0 || closed.signal === "SIGTERM", `start script should stop cleanly: ${JSON.stringify(closed)}\n${child.stderrText}`);
    await assertHttpUnavailable(`${apiUrl}/health`);
    record("S149", { start: "emitted API only", health: 200, gracefulShutdown: closed.code === 0 ? "exit 0" : closed.signal, portClosed: true, ViteStarted: false });
  } finally {
    if (child.exitCode === null && child.signalCode === null) await stopProcess(child, "SIGKILL", 5_000, { processGroup: true }).catch(() => {});
  }
}

function copyProductionFiles(fixture, artifactRoot) {
  const rootManifest = readJson(path.join(fixture.root, "package.json"));
  const workspacePaths = ["apps/api", "packages/contracts", "packages/core"];
  const allowedFiles = new Set(["package.json"]);
  const productionRoot = {
    name: "monoatlas-system-production-artifact",
    version: rootManifest.version,
    private: true,
    type: "module",
    ...(rootManifest.engines ? { engines: rootManifest.engines } : {}),
    workspaces: workspacePaths,
    scripts: { start: "npm start --workspace @example/api" },
  };
  jsonFile(artifactRoot, "package.json", productionRoot);
  for (const relative of workspacePaths) {
    const sourceManifest = readJson(path.join(fixture.root, relative, "package.json"));
    const manifest = { ...sourceManifest };
    delete manifest.devDependencies;
    delete manifest.scripts?.build;
    delete manifest.scripts?.dev;
    delete manifest.scripts?.test;
    delete manifest.scripts?.typecheck;
    delete manifest.scripts?.generate;
    jsonFile(artifactRoot, `${relative}/package.json`, manifest);
    allowedFiles.add(`${relative}/package.json`);
    const sourceDist = path.join(fixture.root, relative, "dist");
    const targetDist = path.join(artifactRoot, relative, "dist");
    assert.ok(fs.statSync(sourceDist).isDirectory(), `${relative} must have emitted production files`);
    const collect = (directory, target, prefix) => {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const child = path.posix.join(prefix, entry.name);
        if (entry.name === "tests") continue;
        if (entry.isDirectory()) collect(path.join(directory, entry.name), path.join(target, entry.name), child);
        else if (entry.isFile()) {
          if (entry.name.endsWith(".map")) continue;
          fs.mkdirSync(target, { recursive: true });
          fs.copyFileSync(path.join(directory, entry.name), path.join(target, entry.name));
          allowedFiles.add(child);
        }
        else assert.fail(`Production artifact cannot contain a non-file output: ${child}`);
      }
    };
    collect(sourceDist, targetDist, `${relative}/dist`);
  }
  const actualFiles = [];
  const visit = (directory, prefix = "") => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const child = path.posix.join(prefix, entry.name);
      if (entry.isDirectory()) visit(path.join(directory, entry.name), child);
      else if (entry.isFile()) actualFiles.push(child);
      else assert.fail(`Production artifact cannot contain a non-file output: ${child}`);
    }
  };
  visit(artifactRoot);
  assert.deepEqual(actualFiles.sort(), [...allowedFiles].sort(), "production artifact must contain only package manifests and emitted dist files");
  assert.ok(!actualFiles.some((filename) => !filename.split("/").includes("dist") && /(^|\/)(?:src|tests|scripts|node_modules)\//.test(filename)),
    "production artifact must not contain source, tests, scripts, or preinstalled dependencies");
  return actualFiles;
}

async function verifyProductionArtifact(fixture) {
  const artifactRoot = path.join(scratch, "production-artifact");
  fs.mkdirSync(artifactRoot);
  const files = copyProductionFiles(fixture, artifactRoot);
  const beforeInstall = files.map((relative) => ({ path: relative, sha256: sha256(fs.readFileSync(path.join(artifactRoot, relative))) }));
  run(npm, ["install", "--omit=dev", "--no-audit", "--no-fund"], artifactRoot, { timeoutMs: 300_000 });
  const installedRequire = createRequire(path.join(artifactRoot, "package.json"));
  assert.ok(installedRequire.resolve("fastify"), "production install must include the API's runtime framework");
  assert.throws(() => installedRequire.resolve("typescript"), "production install must omit build tooling");
  assert.throws(() => installedRequire.resolve("@monoatlas/cli"), "production install must not depend on MonoAtlas at runtime");

  const port = await availablePort();
  const apiUrl = `http://127.0.0.1:${port}`;
  const child = startProcess(npm, ["run", "start"], artifactRoot, { HOST: "127.0.0.1", PORT: String(port) }, { detached: true });
  children.add(child);
  try {
    const health = await waitForHttp(child, `${apiUrl}/health`);
    assert.equal(health.status, 200, "production artifact health endpoint must respond");
    const created = await fetch(`${apiUrl}/api/v1/notes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "production artifact note", tag: "smoke" }),
    });
    assert.equal(created.status, 201, "production artifact must complete a business write");
    const note = await created.json();
    assertNoteDto(note, { title: "production artifact note", tag: "smoke" });
    const listed = await fetch(`${apiUrl}/api/v1/notes`);
    assert.equal(listed.status, 200);
    assert.ok((await listed.json()).some(({ id }) => id === note.id), "production artifact must read back the created business record");
    const stopped = await stopProcess(child, "SIGTERM", 20_000, { processGroup: true });
    children.delete(child);
    assert.ok(stopped.code === 0 || stopped.signal === "SIGTERM", `production process should stop cleanly: ${JSON.stringify(stopped)}\n${child.stderrText}`);
    await assertHttpUnavailable(`${apiUrl}/health`);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      await stopProcess(child, "SIGKILL", 5_000, { processGroup: true }).catch(() => {});
      children.delete(child);
    }
  }
  const installedFiles = [];
  const visit = (directory, prefix = "") => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const childPath = path.posix.join(prefix, entry.name);
      if (childPath === "node_modules") continue;
      if (entry.isDirectory()) visit(path.join(directory, entry.name), childPath);
      else if (entry.isFile()) installedFiles.push(childPath);
    }
  };
  visit(artifactRoot);
  assert.ok(!installedFiles.some((filename) => !filename.split("/").includes("dist") && /(^|\/)(?:src|tests|scripts)\//.test(filename)),
    "production install and runtime must not require source files");
  record("R10 production artifact", {
    sourceCheckout: false,
    copiedContents: "package manifests and emitted dist only",
    install: "npm install --omit=dev",
    buildToolsPresent: false,
    healthStatus: 200,
    businessFlow: "POST note and GET read-back passed",
    shutdown: "SIGTERM and port closure passed",
    files: beforeInstall,
  });
}

async function verifyDatabaseUnavailable(fixture, server, cluster, validToken) {
  stopPostgres(cluster);
  try {
    const failed = await fetch(`${server.apiOrigin}/api/v1/notes`, {
      headers: validToken ? { authorization: `Bearer ${validToken}` } : {},
      signal: AbortSignal.timeout(12_000),
    });
    const body = await failed.json();
    assert.equal(failed.status, 503);
    assert.deepEqual(Object.keys(body).sort(), ["code", "message"]);
    assert.equal(body.code, "DEPENDENCY_UNAVAILABLE");
    assert.doesNotMatch(JSON.stringify(body), /password|postgresql:|127\.0\.0\.1|stack/);
  } finally {
    restartPostgres(cluster);
  }
  const recovered = await fetch(`${server.apiOrigin}/api/v1/notes`, {
    headers: validToken ? { authorization: `Bearer ${validToken}` } : {},
    signal: AbortSignal.timeout(20_000),
  });
  assert.equal(recovered.status, 200, "bounded database failure must recover after the local database restarts");
  record("S143", { unavailableDatabase: "503 DEPENDENCY_UNAVAILABLE", recoveryAfterRestart: "passed", unboundedRetry: false });
}

async function verifyInvalidRuntimeEnvironment(fixture, cluster = null) {
  const validEnvironment = cluster ? {
    DATABASE_URL: cluster.databaseUrl,
    JWT_SECRET: "monoatlas-system-acceptance-jwt-secret-0001",
    CORS_ORIGIN: "http://127.0.0.1:5173",
  } : {};
  const invalidPortStartedAt = Date.now();
  const result = run(npm, ["run", "start"], fixture.root, {
    acceptedStatuses: [1], timeoutMs: 15_000, env: { ...validEnvironment, HOST: "127.0.0.1", PORT: "not-a-port" },
  });
  const invalidPortElapsedMs = Date.now() - invalidPortStartedAt;
  const invalidPortOutput = `${result.stdout}\n${result.stderr}`;
  assert.match(invalidPortOutput, /Server startup failed\./i,
    "startup errors should use the generic sanitized failure message");
  assert.doesNotMatch(invalidPortOutput, /monoatlas-system-acceptance-jwt-secret-0001|postgresql:\/\//);
  assert.ok(invalidPortElapsedMs < 15_000);
  const evidence150 = { invalidPort: { exit: result.status, elapsedMs: invalidPortElapsedMs, failFast: true, sanitizedFailure: true } };
  if (cluster && fixture.model.applications.api.architecture.modules.notes.storage === "postgres" &&
      fixture.model.applications.api.architecture.fastify.options.jwt) {
    const missingDatabaseStartedAt = Date.now();
    const missingDatabase = run(npm, ["run", "start"], fixture.root, {
      acceptedStatuses: [1], timeoutMs: 15_000,
      env: { HOST: "127.0.0.1", PORT: "3000", JWT_SECRET: validEnvironment.JWT_SECRET, CORS_ORIGIN: validEnvironment.CORS_ORIGIN },
    });
    const missingDatabaseOutput = `${missingDatabase.stdout}\n${missingDatabase.stderr}`;
    assert.match(missingDatabaseOutput, /Server startup failed\./i,
      "missing PostgreSQL configuration should fail fast with the generic sanitized message");
    assert.doesNotMatch(missingDatabaseOutput, /monoatlas-system-acceptance-jwt-secret-0001|postgresql:\/\//);
    const missingDatabaseElapsedMs = Date.now() - missingDatabaseStartedAt;
    assert.ok(missingDatabaseElapsedMs < 15_000);

    const missingJwtStartedAt = Date.now();
    const missingJwt = run(npm, ["run", "start"], fixture.root, {
      acceptedStatuses: [1], timeoutMs: 15_000,
      env: { HOST: "127.0.0.1", PORT: "3000", DATABASE_URL: cluster.databaseUrl, CORS_ORIGIN: validEnvironment.CORS_ORIGIN },
    });
    const missingJwtOutput = `${missingJwt.stdout}\n${missingJwt.stderr}`;
    assert.match(missingJwtOutput, /Server startup failed\./i,
      "auth-enabled startup without its required secret should fail fast with the generic sanitized message");
    assert.doesNotMatch(missingJwtOutput, /monoatlas-system-acceptance-jwt-secret-0001|postgresql:\/\//);
    const missingJwtElapsedMs = Date.now() - missingJwtStartedAt;
    assert.ok(missingJwtElapsedMs < 15_000);
    evidence150.missingDatabaseUrl = { exit: missingDatabase.status, elapsedMs: missingDatabaseElapsedMs, failFast: true, sanitizedFailure: true };
    evidence150.missingJwtSecret = { exit: missingJwt.status, elapsedMs: missingJwtElapsedMs, failFast: true, sanitizedFailure: true };
  }
  record("S150", evidence150);
}

async function cleanup() {
  for (const child of [...children]) {
    if (child.exitCode === null && child.signalCode === null) {
      await stopProcess(child, "SIGKILL", 5_000, { processGroup: true }).catch(() => {});
    }
  }
  if (browser) {
    await browser.close().catch(() => {});
    browser = null;
  }
  if (postgres?.running) {
    try { stopPostgres(postgres); } catch (error) {
      evidence.cleanupError = error instanceof Error ? error.message : String(error);
    }
  }
  evidence.scratch = keepScratch || !successful ? scratch : "removed-on-exit";
  if (receiptPath) {
    fs.mkdirSync(path.dirname(receiptPath), { recursive: true });
    fs.writeFileSync(receiptPath, `${JSON.stringify(evidence, null, 2)}\n`);
    evidence.receiptPath = receiptPath;
  }
  if (!keepScratch && successful) fs.rmSync(scratch, { recursive: true, force: true });
}

async function main() {
  const installed = await installToolTarballs();
  const architectureApi = installed.architecture;
  const base = await createFixture("proxy-memory", {}, installed);
  await verifyDefaultProfile(installed);
  installWorkspace(base, installed);
  const basePackages = assertHttpOptionDependencies(base);
  assert.ok(!Object.hasOwn(basePackages, "@fastify/jwt"));
  runBuildChecks(base);
  await verifyProductionArtifact(base);
  if (process.env.MONOATLAS_SYSTEM_ARTIFACT_ONLY === "1") {
    successful = true;
    evidence.scratch = keepScratch ? scratch : "removed-on-exit";
    process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`);
    return;
  }
  verifyBaseSystemRuleProbes(installed, base);
  const emittedBundles = fs.readdirSync(path.join(base.root, "apps/client/dist/assets"))
    .map((name) => path.join(base.root, "apps/client/dist/assets", name)).filter((filename) => fs.statSync(filename).isFile());
  assert.ok(emittedBundles.length > 0, "client build must emit browser assets");
  const bundleText = emittedBundles.map((filename) => fs.readFileSync(filename, "utf8")).join("\n");
  assert.doesNotMatch(bundleText, /postgres(?:ql)?:\/\/|JWT_SECRET|DATABASE_URL/, "private persistence/auth values must not appear in the browser bundle");
  const contractManifest = readJson(path.join(base.root, "packages/contracts/package.json"));
  const coreManifest = readJson(path.join(base.root, "packages/core/package.json"));
  const clientManifest = readJson(path.join(base.root, "apps/client/package.json"));
  assert.ok(clientManifest.dependencies?.["@example/contracts"]);
  assert.ok(clientManifest.dependencies?.["@example/core"]);
  assert.ok(!clientManifest.dependencies?.["@example/api"]);
  for (const manifest of [contractManifest, coreManifest]) {
    const dependencies = { ...manifest.dependencies, ...manifest.devDependencies };
    assert.ok(!Object.keys(dependencies).some((name) => name === "fastify" || name.startsWith("@fastify/") || name === "pg"),
      `${manifest.name} must remain browser-safe and transport-independent`);
  }
  verifyContractArtifactDrift(installed, base);
  verifyContractVersionMigration(installed, base);
  verifyRequiredContractTypecheck(base);
  await verifyCoreSemanticDrift(base);
  const enumEvidence = await verifyContractEnumRuntime(base);
  const baseBeforeAnalysis = snapshotWorkspace(base.root);
  const baseAnalysis = cliAnalysis(installed, base);
  assert.deepEqual(snapshotWorkspace(base.root), baseBeforeAnalysis, "installed CLI baseline analysis must not write to the consumer");
  const baseAnalysisEvidence = assertPositiveAnalysis(baseAnalysis, "clean proxy/memory full-system seed", base);
  record("S095", { browserBuild: "passed", publicContractsSubpath: "@example/contracts/v1", contractsAndCoreBrowserSafe: true, noServerImportAlias: true });
  record("S098", { responseFields: ["id", "title", "createdAt", "tag"], timestamp: "ISO-8601", nullableTag: true,
    extraRequestFieldsRejected: true, runtimeEnum: enumEvidence });
  record("S102", { publicApiUrl: "VITE_API_URL", privateDatabaseUrl: "DATABASE_URL", browserBundleContainsNeitherSecret: true });

  const apiPort = await availablePort();
  let clientPort = await availablePort();
  while (clientPort === apiPort) clientPort = await availablePort();
  const proxyServer = await startDev(base, { httpMode: "proxy", apiPort, clientPort });
  let browserResult;
  try {
    browserResult = await verifyBrowserNotes(base, { ...proxyServer, httpMode: "proxy" }, {
      apiUrl: "/api/v1/notes",
    });
    record("S093", { browserToApiToUseCaseToMemoryAdapter: "passed", transport: "Vite proxy", noteId: browserResult.dto.id });
    record("S094", { sharedSchema: "request validation and API serializer", runtimeDTO: "passed", unknownProperties: "rejected" });
    await verifyIdempotencyAndTenantIsolation(browserResult.page, "/api/v1/notes");
    await verifyCoreWatch(base, { ...proxyServer, httpMode: "proxy" }, browserResult.page, "/api/v1/notes");
  } finally {
    await browserResult?.context.close();
    if (browser) { await browser.close(); browser = null; }
    await stopProcess(proxyServer.child, "SIGTERM", 25_000, { processGroup: true });
  }
  await verifyStartProcess(base);

  const active = await createFixture("cors-postgres-http-options", createCanonicalActiveSystemDesign(architectureApi), installed);
  installWorkspace(active, installed);
  assertHttpOptionDependencies(active);
  const activeBuildEnv = { JWT_SECRET: "monoatlas-system-acceptance-jwt-secret-0001", DATABASE_URL: "postgresql://private.acceptance.marker/not-for-browser",
    CORS_ORIGIN: "http://127.0.0.1:5173" };
  runBuildChecks(active, { environment: activeBuildEnv });
  verifyOpenApiExport(active);
  verifyAuthDeclarationRule(installed, active);
  const activeBundles = fs.readdirSync(path.join(active.root, "apps/client/dist/assets"))
    .map((name) => path.join(active.root, "apps/client/dist/assets", name)).filter((filename) => fs.statSync(filename).isFile());
  const activeBundleText = activeBundles.map((filename) => fs.readFileSync(filename, "utf8")).join("\n");
  assert.doesNotMatch(activeBundleText, /monoatlas-system-acceptance-jwt-secret-0001|postgresql:\/\/private\.acceptance\.marker|DATABASE_URL/);
  const cluster = await startPostgres();
  const pgEnv = postgresEnv(cluster, { JWT_SECRET: "monoatlas-system-acceptance-jwt-secret-0001" });
  npmRun(active, ["run", "migrate", "--workspace", "@example/api"], { env: pgEnv });
  npmRun(active, ["run", "test:postgres", "--workspace", "@example/api"], { env: pgEnv });
  runGeneratedSuite(active, "api-postgres-integration", pgEnv, 6);
  const postgresResourceEvidence = verifyPostgresResourceProbes(active, cluster);
  await verifyInvalidRuntimeEnvironment(active, cluster);
  const schemaBeforeAnalysis = postgresQuery(cluster, cluster.databaseName,
    "SELECT version FROM monoatlas_schema_version WHERE singleton = true");
  const activeBeforeAnalysis = snapshotWorkspace(active.root);
  const activeAnalysis = cliAnalysis(installed, active, ["repo"], [0, 1], pgEnv);
  assert.deepEqual(snapshotWorkspace(active.root), activeBeforeAnalysis, "installed CLI PostgreSQL analysis must not write to the consumer");
  const activeAnalysisEvidence = assertPositiveAnalysis(activeAnalysis, "clean CORS/PostgreSQL full-options consumer", active, {
    activeSystemRules: ["API-008", "API-009", "ARTIFACT-001", "ENV-002", "AUTH-001"],
  });
  assert.equal(postgresQuery(cluster, cluster.databaseName,
    "SELECT version FROM monoatlas_schema_version WHERE singleton = true"), schemaBeforeAnalysis,
  "the installed CLI's positive repository check must not mutate durable schema state");
  record("S104", { publicPureCorePackage: "@example/core", applicationUseCaseSharedByImport: false,
    packageBoundary: "installed CLI repo analysis completed read-only; see its reported status and known scoped unknowns", positiveConsumers: [
      { profile: "proxy-memory", ...baseAnalysisEvidence },
      { profile: "cors-postgres-http-options", ...activeAnalysisEvidence },
    ], durableSchemaReadOnly: true });
  record("S141", { adapters: ["memory", "PostgreSQL"], sameGeneratedPort: true, memoryContractSuite: "passed", postgresContractSuite: "passed" });
  record("S142", { postgresTransactionCommitRollback: "covered by installed @example/api test:postgres", cleanup: "passed" });

  const activeApiPort = await availablePort();
  let activeClientPort = await availablePort();
  while (activeClientPort === activeApiPort) activeClientPort = await availablePort();
  const corsServer = await startDev(active, {
    httpMode: active.model.applications.client.transport.mode, apiPort: activeApiPort, clientPort: activeClientPort,
    jwtSecret: pgEnv.JWT_SECRET, databaseUrl: pgEnv.DATABASE_URL,
  });
  let corsBrowser;
  try {
    const activeBrowser = createRequire(path.join(repository, "package.json"))("playwright");
    const chromiumBrowser = await activeBrowser.chromium.launch({ headless: true });
    browser = chromiumBrowser;
    const auth = await runCorsBrowserProbe(chromiumBrowser, { ...corsServer, httpMode: "cors" }, null, pgEnv.JWT_SECRET);
    corsBrowser = auth;
    const httpAbort = await verifyPostgresHttpAbort(active, corsServer, cluster, pgEnv.JWT_SECRET);
    record("S144", { repositoryAdapter: postgresResourceEvidence.abort, http: httpAbort });
    await runMultipartProbe(active, { ...pgEnv, CORS_ORIGIN: corsServer.clientOrigin });
    await runLoggerRedactionProbe(active, { ...pgEnv, CORS_ORIGIN: corsServer.clientOrigin }, pgEnv.JWT_SECRET);
    await verifyReadinessAndExplicitMigration(installed, active, cluster, pgEnv);
    await verifyDatabaseUnavailable(active, corsServer, cluster, auth.validToken);
    await verifyAuthRateAndStorage(active, auth.page, { ...corsServer, httpMode: "cors" },
      { secret: pgEnv.JWT_SECRET, validToken: auth.validToken });
  } finally {
    await corsBrowser?.context.close();
    if (browser) { await browser.close(); browser = null; }
    await stopProcess(corsServer.child, "SIGTERM", 25_000, { processGroup: true });
  }
  stopPostgres(cluster);
  record("S147", { missing: "401", malformed: "401", valid: "200", otherTenant: "isolated" });
  record("S152", { unsupportedWrappers: ["ORM", "undeclared queue wrappers", "WebSocket", "streaming"], status: "outside generated runtime support", coreArchitectureBoundaries: "still checked" });

  successful = true;
  evidence.scratch = keepScratch ? scratch : "removed-on-exit";
  process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`);
}

main().catch((error) => {
  evidence.error = error instanceof Error ? { message: error.message, stack: error.stack } : String(error);
  process.stderr.write(`${JSON.stringify(evidence, null, 2)}\n`);
  process.exitCode = 1;
}).finally(cleanup);
