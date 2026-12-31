import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { packageArchive } from "./package-archive.mjs";
import { loadSeedConfiguration, writeSeedConfiguration } from "./fixtures/seeded-configuration.mjs";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-server-runtime-"));
const toolsRoot = path.join(scratch, "installed-consumer");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const offline = process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1";
const keepScratch = process.env.MONOATLAS_KEEP_SERVER_ACCEPTANCE === "1";
const evidence = {
  apiVersion: "monoatlas.server-runtime-acceptance/v1",
  versions: { node: process.version },
  platform: { os: process.platform, architecture: process.arch },
  artifacts: [],
  scenarios: [],
  limitations: [],
};

function run(executable, args, cwd, acceptedStatuses = [0], timeout = 600_000) {
  const result = spawnSync(executable, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 48 * 1024 * 1024,
    timeout,
    env: {
      ...process.env,
      CI: "1",
      NO_COLOR: "1",
      npm_config_audit: "false",
      npm_config_fund: "false",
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

function record(id, detail = {}) {
  evidence.scenarios.push({ id, status: "passed", ...detail });
}

function sha256(filename) {
  return createHash("sha256").update(fs.readFileSync(filename)).digest("hex");
}

function installToolTarballs() {
  fs.mkdirSync(toolsRoot, { recursive: true });
  jsonFile(toolsRoot, "package.json", {
    name: "monoatlas-server-runtime-consumer",
    version: "1.0.0",
    private: true,
    type: "module",
  });
  const tarballs = ["analyzer", "cli"].map((name) => {
    const { filename, metadata: packed } = packageArchive(name, scratch);
    return { name, filename, sha256: sha256(filename), size: fs.statSync(filename).size,
      files: (packed.files ?? []).map(({ path: file }) => file).sort() };
  });
  run(npm, ["install", ...(offline ? ["--offline"] : []), "--no-audit", "--no-fund", "--no-save", "--no-package-lock", ...tarballs.map(({ filename }) => filename)], toolsRoot);

  const consumerRequire = createRequire(path.join(toolsRoot, "package.json"));
  const cli = path.join(toolsRoot, "node_modules/@monoatlas/cli/bin/matlas.js");
  assert.ok(fs.existsSync(cli), "the CLI must load from its installed tarball");
  const architectureEntry = consumerRequire.resolve("@monoatlas/analyzer/architecture");
  const workspaceEntry = consumerRequire.resolve("@monoatlas/analyzer/workspace");
  evidence.versions.npm = run(npm, ["--version"], toolsRoot).stdout.trim();
  evidence.versions.analyzer = readJson(path.join(toolsRoot, "node_modules/@monoatlas/analyzer/package.json")).version;
  evidence.versions.cli = readJson(path.join(toolsRoot, "node_modules/@monoatlas/cli/package.json")).version;
  evidence.artifacts.push(...tarballs.map(({ name, filename, sha256: digest, size, files }) => ({
    name,
    filename: path.basename(filename),
    sha256: digest,
    size,
    fileCount: files.length,
  })));
  return { cli, consumerRequire, architectureEntry, workspaceEntry };
}

function parseCommandJson(result, label) {
  try {
    return JSON.parse(result.stdout);
  } catch (error) {
    throw new Error(`${label} did not emit JSON\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`, { cause: error });
  }
}

function snapshot(root) {
  const entries = new Map();
  const visit = (directory) => {
    for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
      if ([".git", "node_modules"].includes(item.name)) continue;
      const target = path.join(directory, item.name);
      if (item.isDirectory()) visit(target);
      else entries.set(path.relative(root, target), fs.readFileSync(target));
    }
  };
  visit(root);
  return entries;
}

function assertSnapshotEqual(before, after, label) {
  assert.deepEqual([...after.keys()].sort(), [...before.keys()].sort(), `${label} changed the consumer file set`);
  for (const [relative, content] of before) {
    assert.deepEqual(after.get(relative), content, `${label} changed ${relative}`);
  }
}

function assertDiagnostic(result, ruleId, file) {
  const found = result.diagnostics.filter((diagnostic) =>
    diagnostic.ruleId === ruleId && (!file || (diagnostic.location?.file ?? diagnostic.path) === file));
  assert.ok(found.length > 0, `expected ${ruleId}${file ? ` at ${file}` : ""}; got ${JSON.stringify(result.diagnostics)}`);
  return found;
}

function startProcess(executable, args, cwd, env = {}, { detached = false } = {}) {
  const child = spawn(executable, args, {
    cwd,
    env: { ...process.env, CI: "1", NO_COLOR: "1", ...env },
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

async function waitForHttp(child, url, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Server exited before ${url} became healthy (code=${child.exitCode}, signal=${child.signalCode})\n${child.stdoutText}\n${child.stderrText}`);
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1_500) });
      const body = await response.text();
      if (response.ok) return { status: response.status, headers: Object.fromEntries(response.headers), body };
      lastError = new Error(`HTTP ${response.status}: ${body}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for ${url}: ${lastError?.message ?? "no response"}\n${child.stdoutText}\n${child.stderrText}`);
}

async function stopProcess(child, signal, timeoutMs = 15_000, { processGroup = false } = {}) {
  if (child.exitCode !== null || child.signalCode !== null) {
    return child.closePromise;
  }
  if (processGroup && process.platform !== "win32") process.kill(-child.pid, signal);
  else child.kill(signal);
  let timer;
  const timedOut = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  const closed = await Promise.race([child.closePromise, timedOut]);
  clearTimeout(timer);
  assert.ok(closed, `Server did not exit after ${signal}\n${child.stdoutText}\n${child.stderrText}`);
  return closed;
}

async function assertHttpUnavailable(url, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      await fetch(url, { signal: AbortSignal.timeout(500) });
    } catch (error) {
      lastError = error;
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`HTTP server remained reachable after process cleanup: ${url}; last connection error: ${lastError?.message ?? "none"}`);
}

function makeSeedOptions(options = {}) {
  return {
    applicationId: "api",
    root: "server",
    units: [],
    starters: true,
    example: false,
    registration: "explicit",
    ...options,
  };
}

async function seedFixture({ name, options, cli, seedApi, yaml }) {
  const root = path.join(scratch, "projects", name);
  fs.mkdirSync(root, { recursive: true });
  const design = seedApi.createServerSeedDesign(makeSeedOptions(options));
  assert.equal(design.apiVersion, "monoatlas.server-seed-design/v2");
  const project = seedApi.createServerSeedProject(design);
  assert.equal(project.apiVersion, "monoatlas.seed-project/v1");
  assert.equal(project.design.apiVersion, design.apiVersion);
  assert.ok(project.entries.some(({ path: entryPath, kind }) => entryPath === "package.json" && kind === "file"),
    "the seed projection must include a root workspace manifest");
  assert.ok(project.entries.some(({ path: entryPath, kind }) => entryPath === ".monoatlas/config.yaml" && kind === "file"),
    "the seed projection must include a complete MonoAtlas configuration");
  assert.ok(project.entries.some(({ path: entryPath, kind }) => entryPath === `${design.root}/package.json` && kind === "file"),
    "the seed projection must include the server package manifest");

  const designFile = jsonFile(root, "server-seed-design.json", design);
  const beforeDryRun = snapshot(root);
  const preview = parseCommandJson(run(process.execPath, [cli, "seed", "--design", "server-seed-design.json", "--dry-run", "--format", "json", "--full"], root),
  "installed CLI seed --design --dry-run");
  assertSnapshotEqual(beforeDryRun, snapshot(root), "installed CLI dry-run");
  assert.deepEqual(preview.projection, project.entries, "CLI dry-run and installed public project API must agree");

  const seeded = await seedApi.seedWorkspace(root, { design });
  assert.equal(seeded.apiVersion, "monoatlas.seed/v2");
  assert.deepEqual(seeded.projection, project.entries, "workspace writer must materialize the installed public project API");
  assert.deepEqual(seeded.projection, preview.projection, "dry-run and workspace writer projections must agree");
  fs.rmSync(designFile);

  const appRoot = path.join(root, design.root);
  const rootManifest = readJson(path.join(root, "package.json"));
  const manifest = readJson(path.join(appRoot, "package.json"));
  const configPath = path.join(root, ".monoatlas/config.yaml");
  const authoredConfig = loadSeedConfiguration(seedApi, root).authored;
  assert.equal(authoredConfig.architectureVersion, 4, "server seeds must author the canonical owner architecture version");
  const authoredServerArchitecture = authoredConfig.applications[design.applicationId].architecture;
  assert.ok(authoredServerArchitecture.modules, "server owner architecture must author its modules");
  assert.equal(Object.hasOwn(authoredServerArchitecture, "fastify"), false,
    "canonical server configuration must not persist the private Fastify projection");
  const config = seedApi.readRepositoryConfiguration(authoredConfig);
  assert.equal(config.workspaces?.[design.applicationId]?.root, design.root);
  assert.ok(config.applications[design.applicationId].architecture?.fastify,
    "generated complete config must activate the Fastify architecture model");
  assert.deepEqual(Object.keys(config.applications[design.applicationId].architecture.fastify.modules).sort(), Object.keys(design.architecture.modules).sort());
  assert.equal(Object.hasOwn(authoredConfig.applications[design.applicationId], "units"), false,
    "canonical server application config must omit its private top-level unit projection");
  for (const script of ["build", "test", "start"]) {
    assert.equal(typeof manifest.scripts?.[script], "string", `server manifest must declare ${script}`);
  }
  assert.ok(Array.isArray(rootManifest.workspaces), "root workspace must declare its server package");

  return { name, root, appRoot, design, project, seeded, rootManifest, manifest, config, authoredConfig, configPath, yaml, seedApi };
}

function cliCommand(cli, root, args, acceptedStatuses = [0]) {
  const result = run(process.execPath, [cli, ...args, "--format", "json", "--full"], root, acceptedStatuses);
  return parseCommandJson(result, `installed CLI ${args.join(" ")}`);
}

function installWorkspace(fixture) {
  run(npm, ["install", ...(offline ? ["--offline"] : []), "--no-audit", "--no-fund"], fixture.root);
  const lock = readJson(path.join(fixture.root, "package-lock.json"));
  const installedFastify = lock.packages?.["node_modules/fastify"]?.version;
  const installedKnip = lock.packages?.["node_modules/knip"]?.version;
  const installedTypescript = lock.packages?.["node_modules/typescript"]?.version;
  const installedFastifyPlugin = lock.packages?.["node_modules/fastify-plugin"]?.version;
  if (installedFastify) evidence.versions.fastify = installedFastify;
  if (installedKnip) evidence.versions.knip = installedKnip;
  if (installedTypescript) evidence.versions.typescript = installedTypescript;
  if (installedFastifyPlugin) evidence.versions.fastifyPlugin = installedFastifyPlugin;
  return { installedFastify, installedKnip, installedTypescript, installedFastifyPlugin };
}

function addFastifyPluginProbeDependency(fixture) {
  const manifest = readJson(path.join(fixture.appRoot, "package.json"));
  manifest.devDependencies ??= {};
  manifest.devDependencies["fastify-plugin"] = "5.0.1";
  jsonFile(fixture.appRoot, "package.json", manifest);
  fixture.manifest = manifest;
  return manifest.devDependencies["fastify-plugin"];
}

function disableOpenApiExport(fixture) {
  const manifest = readJson(path.join(fixture.appRoot, "package.json"));
  delete manifest.scripts.postbuild;
  delete manifest.scripts["openapi:export"];
  jsonFile(fixture.appRoot, "package.json", manifest);
  fixture.manifest = manifest;
}

function buildAndTest(fixture) {
  run(npm, ["run", "build"], fixture.root);
  run(npm, ["run", "test"], fixture.root);
  return {
    build: "passed",
    test: "passed",
    buildCommand: "npm run build",
    testCommand: "npm run test",
  };
}

function buildFixtureArtifacts(fixture) {
  run(npm, ["run", "build"], fixture.root);
}

function verifyOpenApiArtifact(fixture) {
  const documentPath = path.join(fixture.appRoot, "dist/openapi.json");
  assert.ok(fs.existsSync(documentPath), "the normal server build should write dist/openapi.json");
  run(npm, ["run", "openapi:export"], fixture.root);
  assert.ok(fs.existsSync(documentPath), "the artifact command should leave dist/openapi.json available");
  const document = readJson(documentPath);
  assert.ok(document.paths?.["/health"]?.get, "the generated artifact should contain the real Fastify health route");
  assert.equal(document.paths["/health"].head, undefined, "synthetic HEAD routes should not be duplicated in OpenAPI");
  assert.equal(document.paths["/openapi.json"], undefined, "artifact export must not add an OpenAPI HTTP endpoint");
  const runtime = runAppProbe(fixture, [
    "const app = buildApp();",
    "await app.ready();",
    "assert.equal((await app.inject({ method: 'GET', url: '/health' })).statusCode, 200);",
    "assert.equal((await app.inject({ method: 'HEAD', url: '/health' })).statusCode, 200);",
    "assert.equal((await app.inject({ method: 'GET', url: '/openapi.json' })).statusCode, 404);",
    "await app.close();",
  ]);
  return { documentPath: path.relative(fixture.root, documentPath).split(path.sep).join("/"), runtime };
}

function appAssemblyPath(fixture) {
  const relative = fixture.config.applications[fixture.design.applicationId].architecture.fastify.entry?.file;
  assert.equal(typeof relative, "string", "the generated Fastify contract must declare the buildApp entry file");
  return path.join(fixture.appRoot, "dist", relative.replace(/\.[cm]?tsx?$/, ".js"));
}

function bootstrapPath(fixture) {
  const start = fixture.manifest.scripts.start;
  assert.match(start, /dist\/src\/app\/bootstrap\/main\.js/, "start must execute the emitted bootstrap module");
  return path.join(fixture.appRoot, "dist/src/app/bootstrap/main.js");
}

function appProbe(appPath, statements) {
  return [
    'import assert from "node:assert/strict";',
    'import { pathToFileURL } from "node:url";',
    `const { buildApp } = await import(pathToFileURL(${JSON.stringify(appPath)}).href);`,
    ...statements,
  ].join("\n");
}

async function runAppProbe(fixture, statements) {
  const result = run(process.execPath, ["--input-type=module", "--eval", appProbe(appAssemblyPath(fixture), statements)], fixture.root);
  return result.stdout;
}

function saveYaml(fixture, value) {
  const configuration = loadSeedConfiguration(fixture.seedApi, fixture.root);
  const target = configuration.authored?.architectureVersion === 4
    ? fixture.seedApi.updateArchitectureDefaultsConfiguration(configuration.authored, value)
    : fixture.seedApi.authorRepositoryConfiguration(value);
  writeSeedConfiguration(fixture.root, configuration, target);
  fixture.config = value;
}

function ruleControl(fixture, ruleId, control) {
  const config = structuredClone(fixture.config);
  const previous = config.tooling.rules?.[ruleId];
  config.tooling.rules[ruleId] = {
    enabled: true,
    severity: "error",
    options: {},
    exceptions: [],
    ...(previous && typeof previous === "object" ? previous : {}),
    ...control,
  };
  saveYaml(fixture, config);
}

function assertNoFastifyDiagnostics(result) {
  const found = result.diagnostics.filter(({ ruleId }) => /^HTTP-(?:00[1-8]|01[3-5])$/.test(ruleId));
  assert.deepEqual(found, [], `expected clean Fastify diagnostics; got ${JSON.stringify(found)}`);
}

function assertOnlyHttpRule(result, ruleId, file) {
  const diagnostics = result.diagnostics.filter(({ ruleId: id }) => /^HTTP-(?:00[1-8]|01[3-5])$/.test(id));
  assert.deepEqual(diagnostics.map(({ ruleId: id, location, path: directPath }) => ({
    ruleId: id,
    file: location?.file ?? directPath,
  })), [{ ruleId, file }], `expected only ${ruleId} at ${file}; got ${JSON.stringify(diagnostics)}`);
  return diagnostics[0];
}

function fastifyResult(analysis, applicationId = "api") {
  const application = analysis.server?.applications?.find(({ id }) => id === applicationId);
  assert.ok(application, `expected server analysis for ${applicationId}; got ${JSON.stringify(analysis.server)}`);
  assert.ok(application.fastify, `expected Fastify facts for ${applicationId}`);
  return application;
}

function generatedRouteSchema({ body = true, params = true, querystring = true, success = true, errors = true } = {}) {
  const schemas = {
    params: { type: "object", properties: { orderId: { type: "string" } }, required: ["orderId"], additionalProperties: false },
    querystring: { type: "object", properties: { limit: { type: "integer" } }, additionalProperties: false },
    body: { type: "object", properties: { label: { type: "string" } }, required: ["label"], additionalProperties: false },
    response: {
      ...(success ? { 201: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false } } : {}),
      ...(errors ? { 400: { type: "object", properties: { error: { type: "string" } }, required: ["error"], additionalProperties: false } } : {}),
    },
  };
  if (!body) delete schemas.body;
  if (!params) delete schemas.params;
  if (!querystring) delete schemas.querystring;
  if (!success && !errors) delete schemas.response;
  return schemas;
}

function writeStaticRoute(fixture, schema, { duplicate = false, dynamic = false } = {}) {
  const unitRoot = `src/modules/${Object.keys(fixture.design.architecture.modules)[0]}`;
  const routeFile = `${unitRoot}/presentation/http/routes.ts`;
  const pluginFile = `${unitRoot}/composition/fastify-plugin.ts`;
  write(fixture.appRoot, `${unitRoot}/presentation/http/route-schema.ts`,
    `export const orderRouteSchema = ${JSON.stringify(schema, null, 2)} as const;\n`);
  const routeSource = dynamic
    ? `import type { FastifyInstance } from "fastify";\n\nfunction buildSchema() { return ${JSON.stringify(schema, null, 2)}; }\n\nexport default async function orderRoutes(app: FastifyInstance): Promise<void> {\n  app.post("/orders/:orderId", { schema: buildSchema() }, async () => ({ id: "order-1" }));\n}\n`
    : `import type { FastifyInstance } from "fastify";\nimport { orderRouteSchema } from "./route-schema.js";\n\nexport default async function orderRoutes(app: FastifyInstance): Promise<void> {\n  app.post("/orders/:orderId", { schema: orderRouteSchema }, async () => ({ id: "order-1" }));\n${duplicate ? `  app.post("/orders/:orderId", { schema: orderRouteSchema }, async () => ({ id: "order-2" }));\n` : ""}}\n`;
  write(fixture.appRoot, routeFile, routeSource);
  write(fixture.appRoot, pluginFile,
    `import type { FastifyInstance } from "fastify";\nimport orderRoutes from "../presentation/http/routes.js";\n\nexport default async function registerOrders(app: FastifyInstance): Promise<void> {\n  await app.register(orderRoutes, { prefix: "/v1" });\n}\n`);

  const config = structuredClone(fixture.config);
  const fastify = config.applications[fixture.design.applicationId].architecture.fastify;
  const contract = {
    file: routeFile,
    kind: "business",
    method: "POST",
    url: "/v1/orders/:orderId",
    body: true,
    query: true,
    success: [{ status: 201, contentType: "application/json" }],
    errors: [{ status: 400, contentType: "application/json" }],
  };
  fastify.routes = [...fastify.routes.filter(({ kind }) => kind === "technical"), contract];
  saveYaml(fixture, config);
  return { routeFile, pluginFile, contract };
}

function routePolicyWorkflow(fixture, cli) {
  const configBefore = structuredClone(fixture.config);
  const schema = generatedRouteSchema();
  const { routeFile, contract } = writeStaticRoute(fixture, schema);
  // The earlier no-starters assertions deliberately inspect the minimal seed.
  // The route-adoption apply below runs a complete check, so realize the
  // declared ports extension with an operational port, use and binding first.
  const moduleRoot = "src/modules/orders";
  write(fixture.appRoot, `${moduleRoot}/application/ports/order-port.types.ts`,
    "export interface OrderPort { record(): void }\n");
  write(fixture.appRoot, `${moduleRoot}/application/record-order.ts`,
    'import type { OrderPort } from "./ports/order-port.types.js";\nexport function recordOrder(port: OrderPort): void { port.record(); }\n');
  write(fixture.appRoot, `${moduleRoot}/infrastructure/adapters/order-adapter.ts`,
    'import type { OrderPort } from "../../application/ports/order-port.types.js";\nexport const orderAdapter: OrderPort = { record() {} };\n');
  write(fixture.appRoot, `${moduleRoot}/composition/order-wiring.ts`,
    'import { recordOrder } from "../application/record-order.js";\nimport { orderAdapter } from "../infrastructure/adapters/order-adapter.js";\nexport function wireOrder(): void { recordOrder(orderAdapter); }\n');
  const routeScope = path.posix.dirname(routeFile);
  const config = structuredClone(fixture.config);
  const fastify = config.applications.api.architecture.fastify;
  fastify.routes = fastify.routes.filter(({ kind }) => kind === "technical");
  fastify.routeCoverage = { paths: [routeScope] };
  saveYaml(fixture, config);
  buildFixtureArtifacts(fixture);
  const source = `server/${routeFile}`;
  const inspectScope = cliCommand(cli, fixture.root, ["inspect", source]);
  assert.ok(JSON.stringify(inspectScope).includes("HTTP-012"), "inspection exposes the selected route policy rule");
  assertDiagnostic(cliCommand(cli, fixture.root, ["repo"], [0, 1]), "HTTP-012", source);
  ruleControl(fixture, "HTTP-012", { enabled: false });
  assert.ok(!cliCommand(cli, fixture.root, ["repo"], [0, 1]).diagnostics.some(({ ruleId }) => ruleId === "HTTP-012"));
  ruleControl(fixture, "HTTP-012", { enabled: true, exceptions: [source] });
  assert.ok(!cliCommand(cli, fixture.root, ["repo"], [0, 1]).diagnostics.some(({ ruleId }) => ruleId === "HTTP-012"));
  ruleControl(fixture, "HTTP-012", { enabled: true, exceptions: [] });

  const routesPath = ".monoatlas/config/server-routes.yaml";
  write(fixture.root, routesPath, fixture.yaml.stringify(fastify.routes));
  const configuration = loadSeedConfiguration(fixture.seedApi, fixture.root);
  const ownerKeys = ["applications", "api"];
  const ownerMount = configuration.configurationMounts
    .filter(({ keys }) => keys.length <= ownerKeys.length && keys.every((key, index) => key === ownerKeys[index]))
    .sort((left, right) => right.keys.length - left.keys.length)[0];
  assert.ok(ownerMount, "server seed must expose the application owner declaration");
  const applicationsPath = path.join(fixture.root, ownerMount.file);
  const architecturePath = [...ownerKeys.slice(ownerMount.keys.length), "architecture", "extensions", "http"];
  const main = fixture.yaml.parseDocument(fs.readFileSync(applicationsPath, "utf8"));
  const include = main.createNode("config/server-routes.yaml");
  include.tag = "!include";
  main.setIn([...architecturePath, "routes"], include);
  const originalYaml = main.toString();
  fs.writeFileSync(applicationsPath, originalYaml);

  const inspection = cliCommand(cli, fixture.root, ["routes", "api"]);
  const row = inspection.routes.find(({ url }) => url === contract.url);
  assert.equal(row.status, "new");
  assert.deepEqual(row.proposal, contract);
  const adopted = cliCommand(cli, fixture.root, ["routes", "api", "--adopt", `POST ${contract.url}`,
    "--expected-fingerprint", inspection.fingerprint, "--save", "routes-acceptance-plan.json"]);
  assert.equal(adopted.plan.status, "reviewable");
  assert.equal(cliCommand(cli, fixture.root, ["apply", "routes-acceptance-plan.json", "--dry-run"]).status, "dry-run");
  const file = path.join(fixture.root, source);
  const originalSource = fs.readFileSync(file, "utf8");
  const fragment = path.join(fixture.root, routesPath);
  const fragmentBefore = fs.readFileSync(fragment, "utf8");
  fs.writeFileSync(file, `${originalSource}\n// Changed after review.\n`);
  assert.equal(cliCommand(cli, fixture.root, ["apply", "routes-acceptance-plan.json"], [1]).status, "rejected");
  assert.equal(fs.readFileSync(fragment, "utf8"), fragmentBefore);
  fs.writeFileSync(file, originalSource);
  const applied = cliCommand(cli, fixture.root, ["apply", "routes-acceptance-plan.json"], [0, 1]);
  assert.equal(applied.status, "completed", JSON.stringify({
    issues: applied.issues, diagnostics: applied.verification.diagnostics, errors: applied.verification.errors,
  }));
  assert.equal(fs.readFileSync(applicationsPath, "utf8"), originalYaml);
  assert.deepEqual(fixture.yaml.parse(fs.readFileSync(fragment, "utf8")).at(-1), contract);
  const appliedAgain = cliCommand(cli, fixture.root, ["apply", "routes-acceptance-plan.json"]);
  assert.equal(appliedAgain.status, "completed");

  const schemaFile = path.join(path.dirname(file), "route-schema.ts");
  fs.writeFileSync(schemaFile, `export const orderRouteSchema = ${JSON.stringify(generatedRouteSchema({ errors: false }))} as const;\n`);
  buildFixtureArtifacts(fixture);
  assertDiagnostic(cliCommand(cli, fixture.root, ["repo"], [0, 1]), "HTTP-006", source);
  assert.deepEqual(fixture.yaml.parse(fs.readFileSync(fragment, "utf8")).at(-1).errors, contract.errors);
  const afterRegression = cliCommand(cli, fixture.root, ["routes", "api"]);
  assert.equal(afterRegression.routes.find(({ url }) => url === contract.url).weakens, true);
  assert.ok(cliCommand(cli, fixture.root, ["routes", "api", "--adopt", `POST ${contract.url}`], [1]).errors.length);
  const reviewedRemoval = cliCommand(cli, fixture.root, ["routes", "api", "--adopt-weaker", `POST ${contract.url}`]);
  assert.equal(reviewedRemoval.plan.status, "reviewable");
  assert.deepEqual(fixture.yaml.parse(fs.readFileSync(fragment, "utf8")).at(-1).errors, contract.errors);

  const specification = "contracts/openapi.json";
  jsonFile(fixture.appRoot, specification, {
    openapi: "3.1.1", info: { title: "Orders", version: "1.0.0" },
    paths: { "/orders/{orderId}": { post: {
      parameters: [{ in: "path", name: "orderId", required: true, schema: { type: "string" } }],
      responses: {
        201: { description: "Created", content: { "application/json": { schema: { type: "object" } } } },
        400: { description: "Invalid", content: { "application/json": { schema: { type: "object" } } } },
        default: { description: "Other response" },
      },
    } } },
  });
  fs.writeFileSync(fragment, fragmentBefore);
  main.setIn([...architecturePath, "decisions", "openapi-import"], {
    file: specification, prefix: "/v1", operations: [{
      method: contract.method, url: contract.url, file: routeFile, kind: "business",
    }],
  });
  fs.writeFileSync(applicationsPath, main.toString());
  const fromOpenApi = cliCommand(cli, fixture.root, ["routes", "api"]);
  const imported = fromOpenApi.routes.find(({ url }) => url === contract.url);
  assert.equal(imported.source, "openapi");
  assert.equal(imported.proposal, null);
  assert.deepEqual(imported.declaration.errors, contract.errors);
  assert.ok(imported.issues.some((issue) => issue.includes("default")));
  const openapiCheck = cliCommand(cli, fixture.root, ["repo"], [0, 1]);
  assertDiagnostic(openapiCheck, "HTTP-006", source);
  assert.ok(!openapiCheck.diagnostics.some(({ ruleId }) => ruleId === "HTTP-012"));
  const configProposal = cliCommand(cli, fixture.root, ["config", "--proposal"]);
  const authored = configProposal.proposal.applications.api.architecture.extensions.http;
  assert.ok(!authored.openapiEvidence && !authored.routes.some(({ url }) => url === contract.url));
  assert.ok(configProposal.model.applications.find(({ id }) => id === "api").architecture.fastify.routes
    .some(({ url }) => url === contract.url));
  saveYaml(fixture, configBefore);
  record("route-policy-workflow", { rule: "HTTP-012", disabled: true, exception: true, staleRefused: true,
    writes: [routesPath], repeatedApply: true, retainedErrorRequirement: "HTTP-006", weakeningRequiresExplicitReview: true,
    openapi: "validated-3.1-input" });
}

async function staticContractAcceptance(fixture, cli, analyzer) {
  disableOpenApiExport(fixture);
  const file = `server/src/modules/${Object.keys(fixture.design.architecture.modules)[0]}/presentation/http/routes.ts`;
  const schema = generatedRouteSchema();
  const { routeFile } = writeStaticRoute(fixture, schema);
  buildFixtureArtifacts(fixture);
  let result = cliCommand(cli, fixture.root, ["repo"], [0, 1]);
  assert.deepEqual(result.errors, [], "positive static contract analysis must complete without setup errors");
  assertNoFastifyDiagnostics(result);
  let analysis = await analyzer.analyzeRepository({ root: fixture.root, command: "repo" });
  let application = fastifyResult(analysis);
  const observed = application.fastify.routes.find((route) => route.path.endsWith(routeFile));
  assert.ok(observed, `expected route facts for ${routeFile}: ${JSON.stringify(application.fastify.routes)}`);
  assert.equal(observed.url, "/v1/orders/:orderId", "nested registration prefix and imported schema route should compose");
  assert.ok(observed.schema.body && observed.schema.params && observed.schema.querystring && observed.schema.response,
    `imported schema should resolve all declared slots: ${JSON.stringify(observed.schema)}`);
  const inspect = cliCommand(cli, fixture.root, ["inspect", file]);
  assert.equal(inspect.analysis?.status, "not-run", "inspection must describe scope without claiming analysis execution");
  record("S086", { positive: "imported-as-const-schema-with-nested-prefix", inspect: "not-run" });

  const missingCases = [
    ["HTTP-002", { body: false }],
    ["HTTP-003", { params: false }],
    ["HTTP-004", { querystring: false }],
    ["HTTP-005", { success: false }],
    ["HTTP-006", { errors: false }],
  ];
  const findingsByRule = {};
  for (const [ruleId, change] of missingCases) {
    writeStaticRoute(fixture, generatedRouteSchema({ ...{ body: true, params: true, querystring: true, success: true, errors: true }, ...change }));
    buildFixtureArtifacts(fixture);
    result = cliCommand(cli, fixture.root, ["repo"], [0, 1]);
    assert.deepEqual(result.errors, [], `negative ${ruleId} contract analysis must complete without setup errors`);
    const finding = assertOnlyHttpRule(result, ruleId, file);
    findingsByRule[ruleId] = { ruleId, severity: finding.severity ?? "unspecified" };
  }
  record("S087", { independentFindings: [findingsByRule["HTTP-002"], findingsByRule["HTTP-003"], findingsByRule["HTTP-004"]] });
  record("S088", {
    responseFindings: [findingsByRule["HTTP-005"], findingsByRule["HTTP-006"]],
    runtimeStatuses: [201, 400, 404, 413, 415],
    wrongSuccessAndErrorPayloads: "both-fail-as-500",
    runtimeContentType: "application/json",
  });

  // Rule controls are exercised against the same missing body obligation.
  writeStaticRoute(fixture, generatedRouteSchema({ body: false }));
  buildFixtureArtifacts(fixture);
  ruleControl(fixture, "HTTP-002", { enabled: false });
  result = cliCommand(cli, fixture.root, ["repo"], [0, 1]);
  assert.ok(!result.diagnostics.some(({ ruleId }) => ruleId === "HTTP-002"), "disabled HTTP-002 must suppress its finding");
  record("static-controls-disabled", { ruleId: "HTTP-002" });

  writeStaticRoute(fixture, generatedRouteSchema({ params: false }));
  buildFixtureArtifacts(fixture);
  ruleControl(fixture, "HTTP-003", { enabled: true, severity: "warning" });
  result = cliCommand(cli, fixture.root, ["repo"], [0, 1]);
  const warning = assertOnlyHttpRule(result, "HTTP-003", file);
  assert.equal(warning.severity, "warning", `severity override should be visible: ${JSON.stringify(warning)}`);
  record("static-controls-severity", { ruleId: "HTTP-003", severity: warning.severity });

  ruleControl(fixture, "HTTP-003", { enabled: true, severity: "error", exceptions: [file] });
  result = cliCommand(cli, fixture.root, ["repo"], [0, 1]);
  assert.ok(!result.diagnostics.some(({ ruleId }) => ruleId === "HTTP-003"), "matching exception must suppress the finding");
  record("static-controls-exception", { ruleId: "HTTP-003", file });

  // Duplicate coverage is a finding. A dynamic schema is unknown evidence and
  // remains unknown in the public analysis result rather than passing silently.
  writeStaticRoute(fixture, schema, { duplicate: true });
  buildFixtureArtifacts(fixture);
  result = cliCommand(cli, fixture.root, ["repo"], [0, 1]);
  assert.deepEqual(result.errors, [], "duplicate route analysis must complete without setup errors");
  assertDiagnostic(result, "HTTP-007", file);
  await verifyRuntimeDuplicateStartup(fixture);
  record("S090", { staticDuplicateRule: "HTTP-007", runtimeDuplicateRoute: "rejected-at-listen" });

  writeStaticRoute(fixture, schema, { dynamic: true });
  buildFixtureArtifacts(fixture);
  analysis = await analyzer.analyzeRepository({ root: fixture.root, command: "repo" });
  assert.deepEqual(analysis.errors, [], "dynamic schema analysis must complete without setup errors");
  application = fastifyResult(analysis);
  const unknown = application.fastify.unknown.find((item) => item.path?.endsWith(routeFile) &&
    (item.ruleIds ?? []).some((id) => ["HTTP-002", "HTTP-003", "HTTP-004", "HTTP-005", "HTTP-006"].includes(id)));
  assert.ok(unknown, `dynamic schema must remain explicit unknown evidence: ${JSON.stringify(application.fastify.unknown)}`);
  const relevantExecution = (analysis.execution?.records ?? []).filter((item) => item.ruleId === "HTTP-005" ||
    item.ruleApplications?.some(({ ruleId }) => ruleId === "HTTP-005"));
  assert.ok(analysis.unknown.some((item) => (item.ruleIds ?? []).includes("HTTP-005")) || unknown.ruleIds.includes("HTTP-005"),
    "dynamic HTTP-005 coverage must be unknown, not reported as verified");
  record("S089", { path: routeFile, ruleIds: unknown.ruleIds, executionRecords: relevantExecution.length });
}

async function rateLimitAcceptance(fixture, cli) {
  const fastify = fixture.config.applications.api.architecture.fastify;
  assert.deepEqual(fastify.options.rateLimit, { max: 2, timeWindowMs: 500 },
    "the imported seed must retain the explicitly selected rate limit");
  const manifest = readJson(path.join(fixture.appRoot, "package.json"));
  assert.equal(typeof manifest.dependencies?.["@fastify/rate-limit"], "string",
    "the generated manifest must declare the selected rate-limit plugin");

  buildFixtureArtifacts(fixture);
  let result = cliCommand(cli, fixture.root, ["repo"], [0, 1]);
  assert.deepEqual(result.errors, [], "rate-limit analysis must complete without setup errors");
  assertNoFastifyDiagnostics(result);
  const rateLimitRecords = result.execution.records.filter(({ ruleId }) => ["HTTP-013", "HTTP-014", "HTTP-015"].includes(ruleId));
  for (const ruleId of ["HTTP-013", "HTTP-014", "HTTP-015"]) {
    assert.ok(rateLimitRecords.some(({ ruleId: id, status }) => id === ruleId && status === "completed"),
      `${ruleId} must execute against the generated rate-limit registration: ${JSON.stringify(rateLimitRecords)}`);
  }
  record("http-rate-limit-positive", {
    application: "api", rules: ["HTTP-013", "HTTP-014", "HTTP-015"],
    parameters: fastify.options.rateLimit, dependency: manifest.dependencies["@fastify/rate-limit"],
  });

  const generatedEntry = path.join(fixture.appRoot, fastify.entry.file);
  const originalSource = fs.readFileSync(generatedEntry, "utf8");
  const registration = /app\.register\(fastifyRateLimit,\s*\{[\s\S]*?\n\s*\}\);?/;
  assert.match(originalSource, registration, "the factory must register the configured request budget and window");
  assert.match(originalSource, /max: 2,/);
  assert.match(originalSource, /timeWindow: 500,/);
  const source = `server/${fastify.entry.file}`;

  fs.writeFileSync(generatedEntry, originalSource.replace(registration, ""));
  result = cliCommand(cli, fixture.root, ["repo"], [0, 1]);
  assertDiagnostic(result, "HTTP-013", source);
  fs.writeFileSync(generatedEntry, originalSource);

  fs.writeFileSync(generatedEntry, originalSource.replace("max: 2", "max: 3"));
  result = cliCommand(cli, fixture.root, ["repo"], [0, 1]);
  assertDiagnostic(result, "HTTP-014", source);
  fs.writeFileSync(generatedEntry, originalSource.replace("timeWindow: 500", "timeWindow: 1000"));
  result = cliCommand(cli, fixture.root, ["repo"], [0, 1]);
  assertDiagnostic(result, "HTTP-015", source);
  fs.writeFileSync(generatedEntry, originalSource);

  fs.writeFileSync(generatedEntry, originalSource.replace("max: 2", "max: 3"));
  ruleControl(fixture, "HTTP-014", { enabled: false });
  result = cliCommand(cli, fixture.root, ["repo"], [0, 1]);
  assert.ok(!result.diagnostics.some(({ ruleId }) => ruleId === "HTTP-014"), "disabled HTTP-014 must suppress its finding");
  ruleControl(fixture, "HTTP-014", { enabled: true, exceptions: [source] });
  result = cliCommand(cli, fixture.root, ["repo"], [0, 1]);
  assert.ok(!result.diagnostics.some(({ ruleId }) => ruleId === "HTTP-014"), "the owner-scoped exception must suppress its finding");
  ruleControl(fixture, "HTTP-014", { enabled: true, exceptions: [] });
  fs.writeFileSync(generatedEntry, originalSource);
  result = cliCommand(cli, fixture.root, ["repo"], [0, 1]);
  assertNoFastifyDiagnostics(result);
  record("http-rate-limit-controls", { disabled: "HTTP-014", exception: source });

  const planRequest = path.join(fixture.root, "rate-limit-change.json");
  const planFile = path.join(fixture.root, "rate-limit-plan.json");
  const changedArchitecture = structuredClone(fixture.config.applications.api.architecture);
  changedArchitecture.fastify.options.rateLimit.max = 3;
  jsonFile(fixture.root, path.basename(planRequest), {
    kind: "configure-server", application: "api", architecture: changedArchitecture,
  });
  const planned = cliCommand(cli, fixture.root, ["plan", path.basename(planRequest), "--save", path.basename(planFile)], [0, 1]);
  assert.ok(["requires-work", "reviewable"].includes(planned.status), JSON.stringify(planned));
  const plannedPaths = planned.operations.map(({ path: operationPath }) => operationPath);
  for (const expectedPath of [
    ".monoatlas/config.yaml",
    `server/${fastify.entry.file}`,
    "server/tests/integration/server-runtime.integration.test.ts",
  ]) {
    assert.ok(plannedPaths.includes(expectedPath),
      `rate-limit changes must plan config, factory, and generated-test updates; got ${JSON.stringify(plannedPaths)}`);
  }
  const plannedSource = fs.readFileSync(generatedEntry, "utf8");
  fs.writeFileSync(generatedEntry, `${plannedSource}\n// Changed after review.\n`);
  const staleApply = cliCommand(cli, fixture.root, ["apply", path.basename(planFile)], [1]);
  assert.equal(staleApply.status, "rejected", "apply must reject a factory changed after the plan was reviewed");
  assert.equal(loadSeedConfiguration(fixture.seedApi, fixture.root).parsed
    .applications.api.architecture.fastify.options.rateLimit.max, 2,
  "a rejected stale plan must leave the declared limiter value unchanged");
  fs.writeFileSync(generatedEntry, plannedSource);
  const applied = cliCommand(cli, fixture.root, ["apply", path.basename(planFile)], [0, 1]);
  assert.ok(applied.ok && ["completed", "requires-work"].includes(applied.status),
    JSON.stringify({ status: applied.status, issues: applied.issues, verification: applied.verification }));
  const changedConfig = loadSeedConfiguration(fixture.seedApi, fixture.root).parsed;
  assert.equal(changedConfig.applications.api.architecture.fastify.options.rateLimit.max, 3,
    "plan apply must update the declared request budget");
  const changedSource = fs.readFileSync(generatedEntry, "utf8");
  assert.match(changedSource, /app\.register\(fastifyRateLimit,\s*\{\s*max:\s*3,/,
    "plan apply must update the recognized factory registration");
  const generatedTestPath = path.join(fixture.appRoot, "tests/integration/server-runtime.integration.test.ts");
  const changedTest = fs.readFileSync(generatedTestPath, "utf8");
  const rateLimitTest = changedTest.match(/\/\/ monoatlas:managed-rate-limit-test:v1\n([\s\S]*?)\n\/\/ monoatlas:managed-rate-limit-test:v1:end/)?.[1];
  assert.ok(rateLimitTest, "plan apply must retain the managed rate-limit integration test");
  assert.match(rateLimitTest, /x-ratelimit-limit.*"3"/,
    "the generated test must assert the updated budget");
  assert.match(rateLimitTest, /context\.mock\.timers\.setTime\(501\)/,
    "the generated test must retain the configured 500ms renewal window");
  const updatedChecks = buildAndTest(fixture);
  const reapplied = cliCommand(cli, fixture.root, ["apply", path.basename(planFile)], [0, 1]);
  assert.ok(reapplied.ok && ["completed", "requires-work"].includes(reapplied.status),
    "reapplying a completed plan must remain safe");
  assert.equal(reapplied.alreadyApplied, true, "applying the completed plan again must be a no-op");
  record("http-rate-limit-plan-apply", { changedParameter: "max", before: 2, after: 3,
    updatedOperations: [".monoatlas/config.yaml", `server/${fastify.entry.file}`, "server/tests/integration/server-runtime.integration.test.ts"],
    updatedGeneratedTest: updatedChecks.test, stalePreconditionRejected: true, retryAfterRestore: true, reapplied: true });

  buildFixtureArtifacts(fixture);
  await runAppProbe(fixture, [
    'const app = buildApp();',
    'assert.equal((await app.inject("/health")).statusCode, 200);',
    'assert.equal((await app.inject("/health")).statusCode, 200);',
    'assert.equal((await app.inject("/health")).statusCode, 200);',
    'assert.equal((await app.inject("/health")).statusCode, 429);',
    'await new Promise((resolve) => setTimeout(resolve, 1_100));',
    'assert.equal((await app.inject("/health")).statusCode, 200);',
    'await app.close();',
  ]);
  result = cliCommand(cli, fixture.root, ["repo"], [0, 1]);
  assert.deepEqual(result.errors, []);
  assertNoFastifyDiagnostics(result);
  record("http-rate-limit-runtime", { accepted: 3, rejectedStatus: 429, renewalAfterMs: 1_100 });
}

async function verifyRuntimeContract(fixture) {
  const stdout = await runAppProbe(fixture, [
    'const app = buildApp();',
    'let closed = 0;',
    'app.addHook("onClose", async () => { closed += 1; });',
    'app.get("/__acceptance/success-response-invalid", { schema: { response: { 200: { type: "object", properties: { accepted: { type: "boolean" } }, required: ["accepted"], additionalProperties: false } } } }, async () => ({ unexpected: true }));',
    'app.get("/__acceptance/error-response-invalid", { schema: { response: { 400: { type: "object", properties: { statusCode: { type: "integer" }, error: { type: "string" }, message: { type: "string" } }, required: ["statusCode", "error", "message"], additionalProperties: false } } } }, async (_request, reply) => reply.code(400).send({ statusCode: 400, error: "Bad Request" }));',
    'assert.equal(app.server.listening, false, "buildApp must not open a listener");',
    'const health = await app.inject({ method: "GET", url: "/health" });',
    'assert.equal(health.statusCode, 200);',
    'assert.deepEqual(health.json(), { status: "ok" });',
    'assert.match(health.headers["content-type"], /application\\/json/);',
    'const success = await app.inject({ method: "POST", url: "/examples/example-1?dryRun=true", payload: { label: "sample" } });',
    'assert.equal(success.statusCode, 201);',
    'assert.deepEqual(success.json(), { id: "example-1", label: "sample" });',
    'assert.match(success.headers["content-type"], /application\\/json/);',
    'const badBody = await app.inject({ method: "POST", url: "/examples/example-1", payload: {} });',
    'assert.equal(badBody.statusCode, 400);',
    'assert.equal(badBody.json().statusCode, 400);',
    'assert.equal(badBody.json().error, "Bad Request");',
    'assert.match(badBody.json().message, /label/);',
    'assert.match(badBody.headers["content-type"], /application\\/json/);',
    'const malformed = await app.inject({ method: "POST", url: "/examples/example-1", headers: { "content-type": "application/json" }, payload: "{" });',
    'assert.equal(malformed.statusCode, 400);',
    'assert.equal(malformed.json().statusCode, 400);',
    'const badQuery = await app.inject({ method: "POST", url: "/examples/example-1?dryRun=no", payload: { label: "sample" } });',
    'assert.equal(badQuery.statusCode, 400);',
    'const tooLarge = await app.inject({ method: "POST", url: "/examples/example-1", headers: { "content-type": "application/json" }, payload: Buffer.alloc(1_048_577, 32) });',
    'assert.equal(tooLarge.statusCode, 413);',
    'assert.equal(tooLarge.json().statusCode, 413);',
    'assert.equal(tooLarge.json().error, "Payload Too Large");',
    'assert.match(tooLarge.headers["content-type"], /application\\/json/);',
    'const unsupported = await app.inject({ method: "POST", url: "/examples/example-1", headers: { "content-type": "application/x-unsupported" }, payload: "label=sample" });',
    'assert.equal(unsupported.statusCode, 415);',
    'assert.equal(unsupported.json().statusCode, 415);',
    'assert.equal(unsupported.json().error, "Unsupported Media Type");',
    'assert.match(unsupported.headers["content-type"], /application\\/json/);',
    'const missing = await app.inject({ method: "GET", url: "/missing" });',
    'assert.equal(missing.statusCode, 404);',
    'assert.equal(missing.json().statusCode, 404);',
    'assert.equal(missing.json().error, "Not Found");',
    'assert.match(missing.headers["content-type"], /application\\/json/);',
    'const badSuccessResponse = await app.inject({ method: "GET", url: "/__acceptance/success-response-invalid" });',
    'assert.equal(badSuccessResponse.statusCode, 500, "invalid successful payload must fail response serialization");',
    'assert.equal(badSuccessResponse.json().statusCode, 500);',
    'assert.equal(badSuccessResponse.json().error, "Internal Server Error");',
    'const badErrorResponse = await app.inject({ method: "GET", url: "/__acceptance/error-response-invalid" });',
    'assert.equal(badErrorResponse.statusCode, 500, "invalid error payload must fail response serialization");',
    'assert.equal(badErrorResponse.json().statusCode, 500);',
    'assert.equal(badErrorResponse.json().error, "Internal Server Error");',
    'await app.ready();',
    'assert.equal(app.server.listening, false);',
    'await app.close();',
    'assert.equal(closed, 1, "closing the built app must run onClose hooks");',
  ]);
  assert.equal(stdout, "", "the emitted factory probe should be silent");

  await runAppProbe(fixture, [
    'const first = buildApp();',
    'const second = buildApp();',
    'assert.notEqual(first, second);',
    'first.decorate("instanceOnly", true);',
    'assert.equal(first.hasDecorator("instanceOnly"), true);',
    'assert.equal(second.hasDecorator("instanceOnly"), false);',
    'const requestSchema = { params: { type: "object", properties: { id: { type: "string" } }, required: ["id"] }, body: { type: "object", properties: { label: { type: "string" } }, required: ["label"] }, response: { 200: { type: "object", properties: { id: { type: "string" }, label: { type: "string" } }, required: ["id", "label"] } } };',
    'const isolatedRoute = async (request) => ({ id: request.params.id, label: request.body.label });',
    'first.post("/__acceptance/state/:id", { schema: requestSchema }, isolatedRoute);',
    'second.post("/__acceptance/state/:id", { schema: requestSchema }, isolatedRoute);',
    'const concurrent = await Promise.all([first.inject({ method: "POST", url: "/__acceptance/state/first", payload: { label: "alpha" } }), second.inject({ method: "POST", url: "/__acceptance/state/second", payload: { label: "beta" } })]);',
    'assert.deepEqual(concurrent.map(response => response.json()), [{ id: "first", label: "alpha" }, { id: "second", label: "beta" }]);',
    'const sequential = await first.inject({ method: "POST", url: "/__acceptance/state/third", payload: { label: "gamma" } });',
    'assert.deepEqual(sequential.json(), { id: "third", label: "gamma" });',
    'assert.equal((await first.inject("/health")).statusCode, 200);',
    'assert.equal((await second.inject("/health")).statusCode, 200);',
    'await Promise.all([first.close(), second.close()]);',
  ]);
}

async function verifyFastifyPluginFailures(fixture) {
  const fastifyPackage = path.join(fixture.appRoot, "package.json");
  const probe = [
    'import assert from "node:assert/strict";',
    'import { createRequire } from "node:module";',
    `const require = createRequire(${JSON.stringify(fastifyPackage)});`,
    'const Fastify = require("fastify");',
    'const fastifyPlugin = require("fastify-plugin");',
    'const broken = Fastify({ logger: false });',
    'broken.register(fastifyPlugin(async () => {}, { name: "requires-missing", dependencies: ["missing-dependency"] }));',
    'await assert.rejects(broken.ready(), /missing-dependency/i);',
    'await broken.close().catch(() => {});',
    'const outOfOrder = Fastify({ logger: false });',
    'outOfOrder.register(fastifyPlugin(async () => {}, { name: "consumer", dependencies: ["late-dependency"] }));',
    'outOfOrder.register(fastifyPlugin(async () => {}, { name: "late-dependency" }));',
    'await assert.rejects(outOfOrder.ready(), /late-dependency/i);',
    'await outOfOrder.close().catch(() => {});',
    'const wrongScope = Fastify({ logger: false });',
    'wrongScope.register(async function encapsulatedProvider(scope) { scope.register(fastifyPlugin(async () => {}, { name: "scoped-dependency" })); });',
    'wrongScope.register(fastifyPlugin(async () => {}, { name: "outside-consumer", dependencies: ["scoped-dependency"] }));',
    'await assert.rejects(wrongScope.ready(), /scoped-dependency/i, "a dependency hidden in a child scope must not satisfy a root plugin");',
    'await wrongScope.close().catch(() => {});',
    'const parent = Fastify({ logger: false });',
    'await parent.register(async function child(childApp) { childApp.decorate("childOnly", true); });',
    'assert.equal(parent.hasDecorator("childOnly"), false, "encapsulated plugin decorator must not leak to the parent");',
    'await parent.close();',
  ].join("\n");
  run(process.execPath, ["--input-type=module", "--eval", probe], fixture.root);
}

async function verifyFastifyPluginPositive(fixture) {
  const fastifyPackage = path.join(fixture.appRoot, "package.json");
  const probe = [
    'import assert from "node:assert/strict";',
    'import { createRequire } from "node:module";',
    `const require = createRequire(${JSON.stringify(fastifyPackage)});`,
    'const Fastify = require("fastify");',
    'const fastifyPlugin = require("fastify-plugin");',
    'const app = Fastify({ logger: false });',
    'app.register(fastifyPlugin(async instance => { instance.decorate("database", true); }, { name: "database" }));',
    'app.register(fastifyPlugin(async instance => { assert.equal(instance.hasDecorator("database"), true); instance.decorate("service", true); }, { name: "service", dependencies: ["database"] }));',
    'await app.ready();',
    'assert.equal(app.hasDecorator("service"), true, "dependency plugin must be visible in the shared root scope");',
    'await app.close();',
    'const scoped = Fastify({ logger: false });',
    'let childScopeObserved = false;',
    'scoped.register(async function child(childApp) { childApp.decorate("childOnly", true); childScopeObserved = childApp.hasDecorator("childOnly"); });',
    'await scoped.ready();',
    'assert.equal(childScopeObserved, true);',
    'assert.equal(scoped.hasDecorator("childOnly"), false, "ordinary child plugins must keep decorator scope encapsulated");',
    'await scoped.close();',
  ].join("\n");
  run(process.execPath, ["--input-type=module", "--eval", probe], fixture.root);
}

async function verifyRuntimeDuplicateStartup(fixture) {
  const fastifyPackage = path.join(fixture.appRoot, "package.json");
  const probe = [
    'import assert from "node:assert/strict";',
    'import { createRequire } from "node:module";',
    `const require = createRequire(${JSON.stringify(fastifyPackage)});`,
    'const Fastify = require("fastify");',
    'const app = Fastify({ logger: false });',
    'app.register(async function first(instance) { instance.get("/duplicate", async () => ({ value: 1 })); });',
    'app.register(async function second(instance) { instance.get("/duplicate", async () => ({ value: 2 })); });',
    'await assert.rejects(app.listen({ host: "127.0.0.1", port: 0 }), /duplicate|already declared/i);',
    'await app.close().catch(() => {});',
  ].join("\n");
  run(process.execPath, ["--input-type=module", "--eval", probe], fixture.root);
}

async function verifyInstalledProcess(fixture, signal, { packageScript = false } = {}) {
  const port = await availablePort();
  const processGroup = packageScript && process.platform !== "win32";
  const executable = packageScript ? npm : process.execPath;
  const args = packageScript
    ? ["run", "start", "--workspace", fixture.manifest.name]
    : [bootstrapPath(fixture)];
  const cwd = packageScript ? fixture.root : fixture.appRoot;
  const child = startProcess(executable, args, cwd, {
    HOST: "127.0.0.1",
    PORT: String(port),
  }, { detached: processGroup });
  const url = `http://127.0.0.1:${port}/health`;
  try {
    const response = await waitForHttp(child, url);
    assert.equal(response.status, 200);
    assert.deepEqual(JSON.parse(response.body), { status: "ok" });
    const closed = await stopProcess(child, signal, 15_000, { processGroup });
    if (packageScript) {
      assert.ok(closed.code === 0 || closed.signal === signal,
        `the npm wrapper should stop after ${signal}: ${JSON.stringify(closed)}\n${child.stderrText}`);
      if (process.platform === "win32") evidence.limitations.push("Windows npm wrapper signal forwarding is not evidence of graceful Node shutdown; direct emitted-process checks cover graceful signal behavior.");
      await assertHttpUnavailable(url);
    } else {
      assert.equal(closed.code, 0, `${signal} shutdown should exit successfully: ${child.stderrText}`);
      assert.equal(closed.signal, null, "signal handler should close cleanly rather than terminate by signal");
      await assertHttpUnavailable(url);
    }
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      if (processGroup && process.platform !== "win32") process.kill(-child.pid, "SIGKILL");
      else child.kill("SIGKILL");
    }
  }
}

async function verifyConcurrentProcesses(fixture) {
  const firstPort = await availablePort();
  const secondPort = await availablePort();
  assert.notEqual(firstPort, secondPort, "concurrent process probes require separate ports");
  const first = startProcess(process.execPath, [bootstrapPath(fixture)], fixture.appRoot, {
    HOST: "127.0.0.1",
    PORT: String(firstPort),
  });
  const second = startProcess(process.execPath, [bootstrapPath(fixture)], fixture.appRoot, {
    HOST: "127.0.0.1",
    PORT: String(secondPort),
  });
  try {
    const [firstResponse, secondResponse] = await Promise.all([
      waitForHttp(first, `http://127.0.0.1:${firstPort}/health`),
      waitForHttp(second, `http://127.0.0.1:${secondPort}/health`),
    ]);
    for (const response of [firstResponse, secondResponse]) {
      assert.equal(response.status, 200);
      assert.deepEqual(JSON.parse(response.body), { status: "ok" });
    }
    const [term, interrupt] = await Promise.all([stopProcess(first, "SIGTERM"), stopProcess(second, "SIGINT")]);
    for (const [signal, result] of [["SIGTERM", term], ["SIGINT", interrupt]]) {
      assert.equal(result.code, 0, `${signal} process should exit successfully`);
      assert.equal(result.signal, null, `${signal} should close through the bootstrap handler`);
    }
  } finally {
    if (first.exitCode === null && first.signalCode === null) first.kill("SIGKILL");
    if (second.exitCode === null && second.signalCode === null) second.kill("SIGKILL");
  }
}

async function main() {
  const installed = installToolTarballs();
  const architectureApi = await import(pathToFileURL(installed.architectureEntry).href);
  const workspaceApi = await import(pathToFileURL(installed.workspaceEntry).href);
  const analyzerEntry = installed.consumerRequire.resolve("@monoatlas/analyzer");
  const analyzer = await import(pathToFileURL(analyzerEntry).href);
  const yaml = installed.consumerRequire("yaml");
  const configurationApi = await import(pathToFileURL(installed.consumerRequire.resolve("@monoatlas/analyzer/config")).href);
  const seedApi = { ...architectureApi, ...configurationApi, seedWorkspace: workspaceApi.seedWorkspace };

  // S081: fresh consumer, default explicit design, CLI preview, public writer,
  // workspace install/build/test, and an emitted process serving health.
  const minimal = await seedFixture({ name: "minimal", options: {}, cli: installed.cli, seedApi, yaml });
  const minimalDeps = installWorkspace(minimal);
  assert.equal(minimalDeps.installedFastify, "5.12.7");
  const minimalChecks = buildAndTest(minimal);
  const openApi = verifyOpenApiArtifact(minimal);
  record("standalone-openapi-artifact", { output: openApi.documentPath,
    includesHealth: true, excludesSyntheticHead: true, noHttpEndpoint: true });
  const minimalAnalysis = cliCommand(installed.cli, minimal.root, ["repo"], [0, 1]);
  assert.deepEqual(minimalAnalysis.errors, [], "installed CLI repo analysis should load the generated minimal server config");
  assertNoFastifyDiagnostics(minimalAnalysis);
  await verifyInstalledProcess(minimal, "SIGTERM", { packageScript: true });

  // S082: omitting optional starters keeps required source and project wiring.
  const noStarters = await seedFixture({ name: "no-starters", options: { units: ["orders"], starters: false }, cli: installed.cli, seedApi, yaml });
  assert.ok(!noStarters.project.entries.some(({ path: entryPath }) => entryPath.startsWith("server/src/modules/orders/") && entryPath.endsWith("/README.md")),
    "starters:false should omit optional unit layer README files");
  assert.ok(noStarters.project.entries.some(({ path: entryPath, content }) =>
    entryPath === "server/src/modules/orders/register-http.ts" && /export \{ default \}/.test(content)),
    "the reserved registration entry must exist when starters are disabled");
  assert.ok(noStarters.project.entries.some(({ path: entryPath, content }) =>
    entryPath === "server/src/modules/orders/index.ts" && !/export default/.test(content)),
    "the public module entry must remain a business API entry when starters are disabled");
  const noStarterDeps = installWorkspace(noStarters);
  const noStarterChecks = buildAndTest(noStarters);
  assert.ok(noStarterDeps.installedFastify);
  const rateLimit = await seedFixture({ name: "rate-limit", options: {
    httpOptions: { ...seedApi.getDisabledHttpRuntimeOptions(), rateLimit: { max: 2, timeWindowMs: 500 } },
  }, cli: installed.cli, seedApi, yaml });
  installWorkspace(rateLimit);
  const rateLimitBuildAndTest = buildAndTest(rateLimit);
  record("http-rate-limit-generated-tests", {
    build: rateLimitBuildAndTest.build,
    test: rateLimitBuildAndTest.test,
    configuredMax: rateLimit.config.applications.api.architecture.fastify.options.rateLimit.max,
    configuredWindowMs: rateLimit.config.applications.api.architecture.fastify.options.rateLimit.timeWindowMs,
    assertions: ["budget-exhaustion", "429", "window-renewal"],
    beforePlanAndSourceEdits: true,
  });
  await rateLimitAcceptance(rateLimit, installed.cli);
  record("S081", {
    design: "default-explicit",
    ...minimalChecks,
    startScript: "npm run start --workspace",
    healthProcess: "200",
    startScriptCleanup: "health-port-closed",
    noStarters: { build: noStarterChecks.build, test: noStarterChecks.test },
  });

  // S083/S085/S086/S089/S090: optional business example runtime contract,
  // direct factory import, listener-free construction, isolated instances,
  // Fastify failure semantics and request/status handling.
  const example = await seedFixture({ name: "example", options: { units: ["orders"], example: true }, cli: installed.cli, seedApi, yaml });
  const exampleRoute = example.config.applications.api.architecture.fastify.routes.find(({ kind }) => kind === "business");
  assert.ok(exampleRoute && exampleRoute.method === "POST" && exampleRoute.url === "/examples/:exampleId");
  assert.match(exampleRoute.file, /^src\/modules\/orders\/presentation\//);
  const fastifyPluginProbeVersion = addFastifyPluginProbeDependency(example);
  const exampleDeps = installWorkspace(example);
  assert.equal(exampleDeps.installedFastifyPlugin, fastifyPluginProbeVersion);
  const exampleChecks = buildAndTest(example);
  await runAppProbe(example, [
    'const app = buildApp();',
    'assert.equal(app.server.listening, false);',
    'assert.equal((await app.inject("/health")).statusCode, 200);',
    'assert.equal(app.server.listening, false);',
    'await app.close();',
  ]);
  await verifyRuntimeContract(example);
  await verifyFastifyPluginFailures(example);
  await verifyFastifyPluginPositive(example);
  record("S082", {
    publicFactory: "buildApp",
    listenerOpened: false,
    optionalBusinessRoute: exampleRoute.file,
    ...exampleChecks,
  });
  record("S084", { installedFastify: exampleDeps.installedFastify, fixtureDevDependency: { name: "fastify-plugin", version: fastifyPluginProbeVersion }, dependencySatisfied: true, encapsulatedChildScope: true });
  record("S085", { missingDependency: true, wrongRegistrationOrder: true, scopeLeakPrevented: true });
  record("S092", { statuses: [200, 201, 400, 404, 413, 415], validation: "params/query/body", bodyLimit: 1_048_576, contentType: "application/json" });

  // S084/S087/S088/S091: autoload declares concrete entry globs for analysis
  // and dead-code tooling, and emitted processes handle both OS shutdown signals.
  const autoload = await seedFixture({ name: "autoload", options: { units: ["orders"], example: true, registration: "autoload" }, cli: installed.cli, seedApi, yaml });
  const fastifyConfig = autoload.config.applications.api.architecture.fastify;
  assert.equal(fastifyConfig.registration, "autoload");
  assert.ok(fastifyConfig.autoloadEntries.length >= 2);
  const knipConfig = readJson(path.join(autoload.root, ".monoatlas/knip.json"));
  const knipWorkspace = knipConfig.workspaces?.[autoload.design.root];
  assert.ok(knipWorkspace, `Knip must configure workspace ${autoload.design.root}`);
  for (const entry of fastifyConfig.autoloadEntries) assert.ok(knipWorkspace.entry.includes(entry), `Knip must include autoload entry ${entry}`);
  installWorkspace(autoload);
  const autoloadChecks = buildAndTest(autoload);
  const autoloadAnalysis = cliCommand(installed.cli, autoload.root, ["repo"], [0, 1]);
  assert.deepEqual(autoloadAnalysis.errors, []);
  assertNoFastifyDiagnostics(autoloadAnalysis);
  const moduleRegistration = autoloadAnalysis.server.applications[0].fastify.registrations.find((registration) =>
    registration.target === "server/src/modules/orders/register-http.ts" && registration.reachable);
  assert.ok(moduleRegistration, "the generated autoload call must establish reachability of the reserved module registration");
  assert.ok(autoloadAnalysis.execution.records.some(({ ruleId, status }) => ruleId === "HTTP-008" && status === "completed"),
    "HTTP-008 must execute with observed evidence for the generated autoload entry");
  await verifyConcurrentProcesses(autoload);
  record("S083", { instances: 2, appInstancesIsolated: true, requestStateIsolation: "concurrent-and-sequential", emittedProcesses: 2, signals: ["SIGTERM", "SIGINT"], exitCodes: [0, 0] });

  const plantedPath = "server/src/modules/orders/presentation/http/planted-unused.ts";
  write(autoload.appRoot, plantedPath.slice("server/".length), "export const plantedUnused = true;\n");
  const knipPackage = readJson(path.join(autoload.root, "node_modules/knip/package.json"));
  const knipBin = typeof knipPackage.bin === "string" ? knipPackage.bin : knipPackage.bin.knip;
  const knipScript = path.join(autoload.root, "node_modules/knip", knipBin);
  const knipResult = run(process.execPath, [knipScript, "--no-progress", "--config", path.join(autoload.root, ".monoatlas/knip.json")], autoload.root, [0, 1]);
  assert.match(`${knipResult.stdout}\n${knipResult.stderr}`, /planted-unused\.ts/, "actual Knip output must report the planted unused source file");
  assert.doesNotMatch(`${knipResult.stdout}\n${knipResult.stderr}`, /src\/app\/plugins\/health\.ts/, "autoload health entry must remain covered by Knip");
  assert.doesNotMatch(`${knipResult.stdout}\n${knipResult.stderr}`, /src\/modules\/orders\/register-http\.ts/, "autoload module HTTP entry must remain covered by Knip");
  record("S091", { tool: "knip", plantedUnused: plantedPath, autoloadEntriesCovered: true, knipExitCode: knipResult.status, ...autoloadChecks });

  routePolicyWorkflow(noStarters, installed.cli);
  await staticContractAcceptance(example, installed.cli, analyzer);

  evidence.scratch = keepScratch ? scratch : "removed-on-exit";
  process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`);
}

main().catch((error) => {
  evidence.error = error instanceof Error ? { message: error.message, stack: error.stack } : String(error);
  process.stderr.write(`${JSON.stringify(evidence, null, 2)}\n`);
  process.exitCode = 1;
}).finally(() => {
  if (!keepScratch) fs.rmSync(scratch, { recursive: true, force: true });
  else process.stderr.write(`Acceptance scratch retained at ${scratch}\n`);
});
