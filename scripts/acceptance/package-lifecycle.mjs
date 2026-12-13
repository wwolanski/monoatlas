import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { packageArchive } from "./package-archive.mjs";

import { repositoryModelConfig } from "./fixtures/repository-model.mjs";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const repository = path.resolve(scriptDirectory, "../..");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-package-lifecycle-"));
const packageManagerBin = path.dirname(process.execPath);
const npm = path.join(packageManagerBin, process.platform === "win32" ? "npm.cmd" : "npm");
const offline = process.env.MONOATLAS_ACCEPTANCE_OFFLINE !== "0";
const timeoutMs = Number(process.env.MONOATLAS_ACCEPTANCE_TIMEOUT_MS ?? 240_000);
const keepOnFailure = process.env.MONOATLAS_ACCEPTANCE_KEEP_ON_FAILURE === "1";
const apiConsumer = path.join(scratch, "api-consumer");
const generatedRepository = path.join(scratch, "generated-repository");
const publishedConsumer = path.join(scratch, "published-consumer");
const publicApiRepository = path.join(scratch, "public-api-analysis-repository");
const packageRoot = path.join(generatedRepository, "packages/money");
const packageName = "@example/money";
const packageVersion = "0.1.0";
const evidence = {
  acceptance: "R3 installed package lifecycle",
  offline,
  versions: {},
  artifacts: [],
  outcomes: [],
};
let passed = false;

function run(executable, args, cwd, acceptedStatuses = [0]) {
  const result = spawnSync(executable, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    timeout: timeoutMs,
    env: {
      ...process.env,
      CI: "1",
      NO_COLOR: "1",
      npm_config_audit: "false",
      npm_config_fund: "false",
    },
  });
  if (result.error) throw result.error;
  assert.ok(
    acceptedStatuses.includes(result.status),
    executable + " " + args.join(" ") + " exited " + result.status +
      "\nstdout:\n" + (result.stdout ?? "") + "\nstderr:\n" + (result.stderr ?? ""),
  );
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

function npmArgs(args) {
  return [
    ...args,
    "--no-audit",
    "--no-fund",
    ...(offline ? ["--offline"] : []),
  ];
}

function write(root, relative, contents) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
  return filename;
}

function jsonFile(root, relative, value) {
  return write(root, relative, JSON.stringify(value, null, 2) + "\n");
}

function readJson(filename) {
  return JSON.parse(fs.readFileSync(filename, "utf8"));
}

function sha256(filename) {
  return crypto.createHash("sha256").update(fs.readFileSync(filename)).digest("hex");
}

function lockedVersion(lockfile, packagePath) {
  const version = lockfile.packages?.[packagePath]?.version;
  assert.ok(version, "package-lock.json has no locked version at " + packagePath);
  return version;
}

function packageVersionFromRepository(name) {
  return readJson(path.join(repository, "node_modules", name, "package.json")).version;
}

function record(name, detail) {
  evidence.outcomes.push({ name, ...detail });
}

function writeInitialWorkspace() {
  fs.mkdirSync(generatedRepository, { recursive: true });
  const lockfile = readJson(path.join(repository, "package-lock.json"));
  const tools = {
    react: lockedVersion(lockfile, "node_modules/react"),
    reactTypes: lockedVersion(lockfile, "node_modules/@types/react"),
    typescript: lockedVersion(lockfile, "node_modules/typescript"),
    vite: lockedVersion(lockfile, "node_modules/vite"),
  };
  evidence.versions = {
    node: process.version,
    npm: run(npm, ["--version"], generatedRepository).stdout.trim(),
    analyzer: packageVersionFromRepository("@monoatlas/analyzer"),
    cli: packageVersionFromRepository("@monoatlas/cli"),
    ...tools,
  };

  jsonFile(generatedRepository, "package.json", {
    name: "monoatlas-r3-generated-workspace",
    version: "1.0.0",
    private: true,
    type: "module",
    workspaces: ["apps/*", "services/*", "packages/*"],
    devDependencies: {
      "@types/react": tools.reactTypes,
      react: tools.react,
      typescript: tools.typescript,
    },
  });
  jsonFile(generatedRepository, "apps/client/package.json", {
    name: "@example/client",
    version: "1.0.0",
    private: true,
    type: "module",
  });
  jsonFile(generatedRepository, "services/server/package.json", {
    name: "@example/server",
    version: "1.0.0",
    private: true,
    type: "module",
  });
  jsonFile(generatedRepository, ".monoatlas/config.yaml", repositoryModelConfig({
    apps: [{ id: "client", workspaceId: "client", root: "apps/client", units: ["orders"] }],
    servers: [{ id: "server", workspaceId: "server", root: "services/server", units: ["orders"] }],
    packages: [],
    unmanaged: [],
  }));

  return tools;
}

function pack(sourceDirectory, destinationDirectory, label) {
  fs.mkdirSync(destinationDirectory, { recursive: true });
  const result = run(npm, ["pack", "--json", "--pack-destination", destinationDirectory], sourceDirectory);
  let metadata;
  try {
    metadata = JSON.parse(result.stdout)[0];
  } catch (error) {
    throw new Error("npm pack did not return JSON for " + label + ":\n" + result.stdout, { cause: error });
  }
  const filename = path.join(destinationDirectory, metadata.filename);
  assert.ok(fs.existsSync(filename), "npm pack did not create " + filename);
  const files = (metadata.files ?? []).map(({ path: item }) => item).sort();
  const artifact = {
    label,
    filename: metadata.filename,
    sha256: sha256(filename),
    size: fs.statSync(filename).size,
    fileCount: files.length,
    files,
  };
  const summary = { ...artifact };
  delete summary.files;
  evidence.artifacts.push(summary);
  return { filename, metadata, artifact };
}

function createTarballs() {
  fs.mkdirSync(apiConsumer, { recursive: true });
  jsonFile(apiConsumer, "package.json", {
    name: "monoatlas-r3-api-consumer",
    version: "1.0.0",
    private: true,
    type: "module",
  });
  const [analyzer, cli] = ["analyzer", "cli"].map(name => {
    const { filename } = packageArchive(name, scratch);
    const artifact = { label: name, filename: path.basename(filename), sha256: sha256(filename), size: fs.statSync(filename).size };
    evidence.artifacts.push(artifact);
    return { filename, artifact };
  });
  run(npm, npmArgs(["install", "--no-save", "--no-package-lock", analyzer.filename, cli.filename]), apiConsumer);
  assert.ok(fs.existsSync(path.join(apiConsumer, "node_modules/@monoatlas/analyzer/package.json")));
  assert.ok(fs.existsSync(path.join(apiConsumer, "node_modules/@monoatlas/cli/bin/matlas.js")));
  const cliHelp = run(process.execPath, [
    path.join(apiConsumer, "node_modules/@monoatlas/cli/bin/matlas.js"),
    "--help",
  ], apiConsumer);
  assert.match(cliHelp.stdout, /monoatlas|Usage|Commands/i);
  record("packed analyzer and CLI installed outside repository", {
    status: "passed",
    analyzerSha256: analyzer.artifact.sha256,
    cliSha256: cli.artifact.sha256,
    cliHelp: "passed",
  });
  return { analyzer, cli };
}

function createApiRunner() {
  const script = [
    'import assert from "node:assert/strict";',
    'import fs from "node:fs";',
    'import path from "node:path";',
    'import { planRepositoryChange, validateRepositoryChangePlan } from "@monoatlas/analyzer/workspace";',
    'import { applyRepositoryChangePlan } from "@monoatlas/analyzer";',
    "",
    'const root = path.resolve(process.argv[2]);',
    'const request = JSON.parse(fs.readFileSync(process.argv[3], "utf8"));',
    "assert.equal(typeof planRepositoryChange, \"function\");",
    "assert.equal(typeof validateRepositoryChangePlan, \"function\");",
    "assert.equal(typeof applyRepositoryChangePlan, \"function\");",
    "const plan = planRepositoryChange({ root, change: request });",
    'assert.equal(plan.change.kind, "add-package");',
    'assert.ok(plan.operations.some((operation) => operation.path === "packages/money/src/index.ts"),',
    '  "the package creation plan must write its public TypeScript entry");',
    "const validation = validateRepositoryChangePlan({ root, plan });",
    'assert.equal(validation.valid, true, JSON.stringify(validation));',
    'const before = JSON.stringify(snapshot(root));',
    "function snapshot(directory, relative = \".\", result = []) {",
    "  for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {",
    "    if (entry.name === \"node_modules\" || entry.name === \".git\") continue;",
    "    const absolute = path.join(directory, entry.name);",
    "    const child = relative === \".\" ? entry.name : relative + \"/\" + entry.name;",
    "    if (entry.isDirectory()) snapshot(absolute, child, result);",
    "    else if (entry.isFile()) result.push([child, fs.readFileSync(absolute).toString(\"base64\")]);",
    "  }",
    "  return result;",
    "}",
    "const preview = await applyRepositoryChangePlan({ root, plan, dryRun: true });",
    'assert.equal(preview.ok, true, JSON.stringify(preview));',
    'assert.equal(preview.status, "dry-run", JSON.stringify(preview));',
    "assert.deepEqual(JSON.stringify(snapshot(root)), before, \"dry-run apply must leave the repository unchanged\");",
    "const staleFile = path.join(root, \"packages/money/src/index.ts\");",
    "const packagesDirectoryExisted = fs.existsSync(path.join(root, \"packages\"));",
    "fs.mkdirSync(path.dirname(staleFile), { recursive: true });",
    'fs.writeFileSync(staleFile, "// stale input\\n");',
    "const staleValidation = validateRepositoryChangePlan({ root, plan });",
    'assert.equal(staleValidation.valid, false, "changed planner input must make the saved plan stale");',
    "fs.rmSync(path.join(root, \"packages/money\"), { recursive: true, force: true });",
    "if (!packagesDirectoryExisted && fs.existsSync(path.join(root, \"packages\")) && fs.readdirSync(path.join(root, \"packages\")).length === 0) fs.rmdirSync(path.join(root, \"packages\"));",
    "const refreshedValidation = validateRepositoryChangePlan({ root, plan });",
    'assert.equal(refreshedValidation.valid, true, JSON.stringify(refreshedValidation));',
    "const application = await applyRepositoryChangePlan({ root, plan });",
    'assert.equal(application.ok, true, JSON.stringify(application));',
    'assert.ok(["completed", "requires-work"].includes(application.status), JSON.stringify(application));',
    'assert.ok(["passed", "not-run"].includes(application.verification?.status), JSON.stringify(application.verification));',
    "assert.deepEqual(application.operations, preview.operations, \"applied operations must match the reviewed preview\");",
    "for (const operation of preview.operations.filter((entry) => [\"create-file\", \"update-file\"].includes(entry.kind))) {",
    "  assert.equal(fs.readFileSync(path.join(root, operation.path), \"utf8\"), operation.contents,",
    "    \"the applied bytes must equal the reviewed preview at \" + operation.path);",
    "}",
    "fs.writeFileSync(process.argv[4], JSON.stringify({",
    "  planId: plan.id,",
    "  planStatus: plan.status,",
    "  operations: plan.operations.map(({ kind, path: item }) => ({ kind, path: item })),",
    "  validation,",
    "  staleValidation,",
    "  refreshedValidation,",
    "  preview: { ok: preview.ok, status: preview.status, operations: preview.operations },",
    "  application: {",
    "    ok: application.ok,",
    "    status: application.status,",
    "    verification: application.verification?.status ?? \"missing\",",
    "    diagnostics: application.verification?.diagnostics?.length ?? null,",
    "    errors: application.verification?.errors?.length ?? null,",
    "    materializedFiles: preview.operations.filter((entry) => [\"create-file\", \"update-file\"].includes(entry.kind)).length,",
    "  },",
    "}, null, 2) + \"\\n\");",
  ].join("\n");
  return write(apiConsumer, "package-plan-runner.mjs", script);
}

function createPublicApiAnalysisRunner() {
  const script = [
    'import assert from "node:assert/strict";',
    'import crypto from "node:crypto";',
    'import fs from "node:fs";',
    'import path from "node:path";',
    'import { analyzeRepository, inspectRepositoryPath } from "@monoatlas/analyzer";',
    "",
    'const root = path.resolve(process.argv[2]);',
    'const resultPath = path.resolve(process.argv[3]);',
    'const declarationPath = "packages/contracts/dist/index.d.ts";',
    'const typeDeclarationPath = "packages/contracts/dist/types.d.ts";',
    'const leak = [',
    '  \'export { PublicRequest } from "./types.js";\',',
    '  "",',
    '].join("\\n");',
    'const clean = [',
    '  \'import type { FastifyRequest as UnusedRequest } from "fastify";\',',
    '  "export interface PublicValue { value: string }",',
    '  "",',
    '].join("\\n");',
    'const types = [',
    '  \'import type { FastifyRequest as FrameworkRequest } from "fastify";\',',
    '  "type LocalRequest = FrameworkRequest;",',
    '  "interface InternalRequest extends LocalRequest {}",',
    '  "export { InternalRequest as PublicRequest };",',
    '  "",',
    '].join("\\n");',
    'const read = (filename) => fs.readFileSync(path.join(root, filename), "utf8");',
    'const write = (filename, contents) => fs.writeFileSync(path.join(root, filename), contents);',
    'function snapshot(directory, relative = ".", files = []) {',
    '  for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {',
    '    if (["node_modules", ".git"].includes(entry.name)) continue;',
    '    const absolute = path.join(directory, entry.name);',
    '    const child = relative === "." ? entry.name : relative + "/" + entry.name;',
    '    if (entry.isDirectory()) snapshot(absolute, child, files);',
    '    else if (entry.isFile()) files.push([child, crypto.createHash("sha256").update(fs.readFileSync(absolute)).digest("hex")]);',
    '  }',
    '  return files;',
    '}',
    'async function analyze(name) {',
    '  const before = JSON.stringify(snapshot(root));',
    '  const result = await analyzeRepository({ root, command: "repo" });',
    '  assert.deepEqual(JSON.stringify(snapshot(root)), before, name + " check must not emit or mutate files");',
    '  const facts = result.graph?.packageContractFacts ?? {};',
    '  const diagnostics = result.diagnostics.filter((item) => item.ruleId === "API-007").map((item) => ({',
    '    ruleId: item.ruleId, file: item.location.file, severity: item.severity, message: item.message,',
    '  }));',
    '  return { result, facts, diagnostics };',
    '}',
    'function setConfig(control) {',
    '  const filename = path.join(root, ".monoatlas/config.yaml");',
    '  const config = JSON.parse(fs.readFileSync(filename, "utf8"));',
    '  if (control === undefined) delete config.tooling.rules["API-007"];',
    '  else config.tooling.rules["API-007"] = control;',
    '  fs.writeFileSync(filename, JSON.stringify(config, null, 2) + "\\n");',
    '}',
    'const outcomes = [];',
    'write("packages/contracts/dist/index.d.ts", leak);',
    'write("packages/contracts/dist/types.d.ts", types);',
    'setConfig(undefined);',
    'const exposed = await analyze("Fastify public declaration");',
    'assert.ok(exposed.diagnostics.length > 0, JSON.stringify(exposed.diagnostics));',
    'assert.ok(exposed.diagnostics.every((item) => item.file === typeDeclarationPath), JSON.stringify(exposed.diagnostics));',
    'assert.deepEqual(exposed.result.errors, [], JSON.stringify(exposed.result.errors));',
    'assert.deepEqual(exposed.result.graph.prerequisites, [], JSON.stringify(exposed.result.graph.prerequisites));',
    'assert.deepEqual(exposed.facts.errors, [], JSON.stringify(exposed.facts.errors));',
    'assert.deepEqual(exposed.facts.prerequisites, [], JSON.stringify(exposed.facts.prerequisites));',
    'assert.deepEqual(exposed.facts.typeLeaks.map((item) => item.host).sort(), ["browser", "node"]);',
    'const inspection = inspectRepositoryPath({ root, target: declarationPath });',
    'assert.equal(inspection.package.analysis.status, "not-run");',
    'outcomes.push({ name: "API-007 installed analyzer reports an aliased Fastify declaration leak", status: "passed",',
    '  diagnostics: exposed.diagnostics, typeLeakHosts: exposed.facts.typeLeaks.map((item) => item.host).sort(),',
    '  errors: exposed.result.errors.length, prerequisites: exposed.result.graph.prerequisites.length,',
    '  inspect: inspection.package.analysis.status, noEmit: true });',
    'write(declarationPath, clean);',
    'setConfig(undefined);',
    'const privateImport = await analyze("private unused Fastify import");',
    'assert.deepEqual(privateImport.diagnostics, [], JSON.stringify(privateImport.diagnostics));',
    'assert.deepEqual(privateImport.facts.typeLeaks, []);',
    'assert.deepEqual(privateImport.result.errors, []);',
    'outcomes.push({ name: "unused private Fastify import does not raise API-007", status: "passed", diagnostics: [] });',
    'write(declarationPath, leak);',
    'setConfig(false);',
    'const disabled = await analyze("disabled API-007");',
    'assert.deepEqual(disabled.diagnostics, []);',
    'outcomes.push({ name: "API-007 can be disabled through installed public analyzer config", status: "passed", diagnostics: [] });',
    'setConfig({ enabled: true, exceptions: [], severity: "warning", options: {} });',
    'const warning = await analyze("warning API-007");',
    'assert.ok(warning.diagnostics.length > 0, JSON.stringify({ diagnostics: warning.diagnostics, errors: warning.result.errors, typeLeaks: warning.facts.typeLeaks }));',
    'assert.ok(warning.diagnostics.every((item) => item.severity === "warning"));',
    'outcomes.push({ name: "API-007 severity control is applied by installed public analyzer", status: "passed", diagnostics: warning.diagnostics });',
    'setConfig({ enabled: true, exceptions: [typeDeclarationPath], severity: null, options: {} });',
    'const excepted = await analyze("excepted API-007");',
    'assert.deepEqual(excepted.diagnostics, []);',
    'outcomes.push({ name: "API-007 path exception suppresses its owned declaration", status: "passed", diagnostics: [] });',
    'setConfig(undefined);',
    'fs.rmSync(path.join(root, declarationPath));',
    'const missing = await analyze("missing built declaration");',
    'assert.deepEqual(missing.diagnostics, []);',
    'assert.ok(missing.facts.prerequisites.some((item) => ["missing-artifact", "unresolved"].includes(item.code)), JSON.stringify(missing.facts.prerequisites));',
    'assert.deepEqual(missing.facts.errors, []);',
    'assert.ok(!fs.existsSync(path.join(root, declarationPath)), "analysis must not build the missing declaration");',
    'outcomes.push({ name: "missing declaration stays a prerequisite, not API-007 or a collector error", status: "passed",',
    '  diagnostics: [], prerequisites: missing.facts.prerequisites.map(({ code, field }) => ({ code, field })), errors: missing.facts.errors.length, noEmit: true });',
    'fs.writeFileSync(resultPath, JSON.stringify({ outcomes }, null, 2) + "\\n");',
  ].join("\n");
  return write(apiConsumer, "package-contract-analysis-runner.mjs", script);
}

function createPublicApiAnalysisWorkspace() {
  fs.mkdirSync(publicApiRepository, { recursive: true });
  jsonFile(publicApiRepository, "package.json", {
    name: "monoatlas-r3-public-api-analysis",
    version: "1.0.0",
    private: true,
    type: "module",
    workspaces: ["packages/*"],
  });
  const config = repositoryModelConfig({
    apps: [],
    servers: [],
    packages: [{ id: "contracts", workspaceId: "contracts", root: "packages/contracts", name: "@example/contracts", capabilities: ["browser", "node"] }],
    unmanaged: [],
  });
  config.packages.contracts.contract = {
    kind: "contracts",
    distribution: "publishable",
    entries: { ".": { source: "src/index.ts", capabilities: ["browser", "node"], kind: "runtime" } },
  };
  config.packages.contracts.policy.sourceEntrypoints = ["src/index.ts"];
  config.tooling.tools.eslint.enabled = false;
  config.tooling.tools.typecheck.enabled = false;
  config.tooling.tools.knip.enabled = false;
  config.tooling.tools.output.format = "json";
  config.tooling.typescript.projects = ["packages/contracts/tsconfig.json"];
  config.tooling.typescript.lintProject = "packages/contracts/tsconfig.json";
  config.tooling.tools.typecheck.projects = ["packages/contracts/tsconfig.json"];
  jsonFile(publicApiRepository, ".monoatlas/config.yaml", config);
  jsonFile(publicApiRepository, "packages/contracts/package.json", {
    name: "@example/contracts",
    version: "1.0.0",
    private: true,
    type: "module",
    dependencies: { fastify: "^1.0.0" },
    exports: { ".": { types: "./dist/index.d.ts", import: "./dist/index.js", default: "./dist/index.js" } },
  });
  jsonFile(publicApiRepository, "packages/contracts/tsconfig.json", {
    compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", noEmit: true, strict: true },
    include: ["src/**/*.ts"],
  });
  write(publicApiRepository, "src/index.js", "export {};\n");
  write(publicApiRepository, "packages/contracts/src/index.ts", 'export const publicValue: string = "ready";\n');
  write(publicApiRepository, "packages/contracts/dist/index.js", 'export const publicValue = "ready";\n');
  write(publicApiRepository, "packages/contracts/dist/index.d.ts", 'export interface PublicValue { value: string }\n');
  write(publicApiRepository, "packages/contracts/dist/types.d.ts", 'export interface PublicValue { value: string }\n');
  jsonFile(publicApiRepository, "node_modules/fastify/package.json", {
    name: "fastify", version: "1.0.0", type: "module", types: "index.d.ts",
  });
  write(publicApiRepository, "node_modules/fastify/index.d.ts", "export interface FastifyRequest { method: string }\n");
}

function verifyInstalledPublicApiAnalysis() {
  createPublicApiAnalysisWorkspace();
  const resultFile = path.join(scratch, "public-api-analysis-result.json");
  const runner = createPublicApiAnalysisRunner();
  run(process.execPath, [runner, publicApiRepository, resultFile], apiConsumer);
  const result = readJson(resultFile);
  assert.ok(result.outcomes.length >= 5);
  evidence.outcomes.push(...result.outcomes);
}

function planAndApplyPackage(request, tools) {
  const requestFile = path.join(scratch, "add-package.request.json");
  const resultFile = path.join(scratch, "package-plan-result.json");
  jsonFile(scratch, "add-package.request.json", request);
  const runner = createApiRunner();
  run(process.execPath, [runner, generatedRepository, requestFile, resultFile], apiConsumer);
  const result = readJson(resultFile);
  assert.equal(result.validation.valid, true);
  assert.equal(result.staleValidation.valid, false);
  assert.equal(result.refreshedValidation.valid, true);
  assert.equal(result.preview.status, "dry-run");
  assert.equal(result.application.ok, true);
  assert.ok(fs.existsSync(path.join(packageRoot, "src/index.ts")));
  const clientManifest = readJson(path.join(generatedRepository, "apps/client/package.json"));
  assert.ok(clientManifest.dependencies?.[packageName], "selected consumer manifest must depend on the new package");
  const generatedManifest = readJson(path.join(packageRoot, "package.json"));
  assert.equal(generatedManifest.name, packageName);
  assert.equal(generatedManifest.version, packageVersion);
  record("installed public package planner, preview, stale validation, and apply", {
    status: "passed",
    planId: result.planId,
    planStatus: result.planStatus,
    operations: result.operations,
    staleInputRejected: result.staleValidation.valid === false,
    preview: result.preview.status,
    apply: result.application,
    consumerDependency: clientManifest.dependencies[packageName],
  });
  return { tools, generatedManifest };
}

function authorBrowserConsumerFixture(tools) {
  const manifestPath = path.join(packageRoot, "package.json");
  const manifest = readJson(manifestPath);
  manifest.peerDependencies = { ...manifest.peerDependencies, react: "^" + tools.react };
  manifest.devDependencies = {
    ...manifest.devDependencies,
    "@types/react": tools.reactTypes,
    typescript: tools.typescript,
  };
  manifest.files = ["dist"];
  manifest.sideEffects = ["**/*.css"];
  manifest.exports = {
    ".": {
      types: "./dist/index.d.ts",
      import: "./dist/index.js",
      default: "./dist/index.js",
    },
    "./schema.json": "./dist/schema.json",
    "./styles.css": "./dist/styles.css",
  };
  manifest.scripts.build = "tsc -p tsconfig.json && node scripts/build-assets.mjs";
  jsonFile(generatedRepository, "packages/money/package.json", manifest);

  const tsconfig = readJson(path.join(packageRoot, "tsconfig.json"));
  tsconfig.compilerOptions.jsx = "react-jsx";
  tsconfig.compilerOptions.resolveJsonModule = true;
  tsconfig.include = ["src/**/*.ts", "src/**/*.tsx"];
  jsonFile(generatedRepository, "packages/money/tsconfig.json", tsconfig);

  write(generatedRepository, "packages/money/src/index.ts", [
    'import { createElement } from "react";',
    "",
    "export const packageName = " + JSON.stringify(packageName) + ";",
    "",
    "export function createMoneyLabel(amount: number, currency = \"USD\"): string {",
    "  return new Intl.NumberFormat(\"en-US\", { style: \"currency\", currency }).format(amount);",
    "}",
    "",
    "export function MoneyBadge({ label }: { label: string }): unknown {",
    '  return createElement("span", { className: "money-badge" }, label);',
    "}",
    "",
  ].join("\n"));
  write(generatedRepository, "packages/money/src/schema.json", JSON.stringify({
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "Money",
    type: "object",
    required: ["amount", "currency"],
    properties: {
      amount: { type: "number" },
      currency: { type: "string", minLength: 3, maxLength: 3 },
    },
    additionalProperties: false,
  }, null, 2) + "\n");
  write(generatedRepository, "packages/money/src/styles.css", [
    ".money-badge {",
    "  color: #123456;",
    "  font-variant-numeric: tabular-nums;",
    "}",
    "",
  ].join("\n"));
  write(generatedRepository, "packages/money/scripts/build-assets.mjs", [
    'import fs from "node:fs";',
    'import path from "node:path";',
    'import { fileURLToPath } from "node:url";',
    "const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), \"..\");",
    "fs.copyFileSync(path.join(root, \"src/schema.json\"), path.join(root, \"dist/schema.json\"));",
    "fs.copyFileSync(path.join(root, \"src/styles.css\"), path.join(root, \"dist/styles.css\"));",
    "",
  ].join("\n"));
  write(generatedRepository, "packages/money/acceptance-fixture.provenance.json", JSON.stringify({
    fixture: "r3-installed-package-consumer",
    kind: "authored-browser-package-extension",
    authoredAfter: "installed add-package plan application",
    purpose: ["React peer dependency", "CSS subpath", "schema JSON subpath", "public declaration and runtime outputs"],
  }, null, 2) + "\n");
  return manifest;
}

function installGeneratedWorkspace() {
  const install = run(npm, npmArgs(["install", "--no-package-lock"]), generatedRepository);
  const build = run(npm, ["--workspace", packageName, "run", "build"], generatedRepository);
  for (const relative of ["dist/index.js", "dist/index.d.ts", "dist/schema.json", "dist/styles.css"]) {
    assert.ok(fs.existsSync(path.join(packageRoot, relative)), "build did not emit " + relative);
  }
  const declaration = fs.readFileSync(path.join(packageRoot, "dist/index.d.ts"), "utf8");
  assert.doesNotMatch(declaration, /from\s+["'](?:fastify|express|@prisma\/client|prisma|typeorm|sequelize)["']/);
  record("generated workspace install and explicit package build", {
    status: "passed",
    installStatus: install.status,
    buildStatus: build.status,
    outputs: ["dist/index.js", "dist/index.d.ts", "dist/schema.json", "dist/styles.css"],
    provenance: "packages/money/acceptance-fixture.provenance.json",
  });
}

function createPublishedConsumer(tarball, tools) {
  fs.mkdirSync(publishedConsumer, { recursive: true });
  jsonFile(publishedConsumer, "package.json", {
    name: "monoatlas-r3-published-consumer",
    version: "1.0.0",
    private: true,
    type: "module",
    dependencies: {
      [packageName]: "file:" + tarball,
      react: tools.react,
    },
    devDependencies: {
      "@types/react": tools.reactTypes,
      typescript: tools.typescript,
      vite: tools.vite,
    },
  });
  write(publishedConsumer, "index.html", [
    "<!doctype html>",
    '<html><head><meta charset="UTF-8"><title>Money package consumer</title></head>',
    '<body><main id="root"></main><script type="module" src="/src/main.tsx"></script></body></html>',
    "",
  ].join("\n"));
  write(publishedConsumer, "src/main.tsx", [
    'import { MoneyBadge, createMoneyLabel } from "@example/money";',
    'import schema from "@example/money/schema.json";',
    'import "@example/money/styles.css";',
    "",
    'const amount: number = schema.properties.amount.type === "number" ? 125 : 0;',
    "const label: string = createMoneyLabel(amount);",
    "void MoneyBadge({ label });",
    'document.getElementById("root")!.dataset.schema = schema.title;',
    "",
  ].join("\n"));
  write(publishedConsumer, "tsconfig.json", JSON.stringify({
    compilerOptions: {
      target: "ES2022",
      lib: ["ES2022", "DOM", "DOM.Iterable"],
      module: "ESNext",
      moduleResolution: "Bundler",
      jsx: "react-jsx",
      strict: true,
      noEmit: true,
      skipLibCheck: false,
      resolveJsonModule: true,
      types: ["vite/client"],
    },
    include: ["src/**/*.ts", "src/**/*.tsx"],
  }, null, 2) + "\n");
  const installed = run(npm, npmArgs(["install", "--no-package-lock"]), publishedConsumer);
  return installed;
}

function consumerTool(consumer, name) {
  const suffix = process.platform === "win32" ? ".cmd" : "";
  return path.join(consumer, "node_modules", ".bin", name + suffix);
}

function runConsumerNode(filename, acceptedStatuses = [0]) {
  return run(process.execPath, [filename], publishedConsumer, acceptedStatuses);
}

function assertExpectedFailure(result, pattern, label) {
  assert.notEqual(result.status, 0, label + " unexpectedly succeeded");
  assert.match(result.stdout + "\n" + result.stderr, pattern, label + " did not report the expected missing artifact");
  return {
    status: result.status,
    evidence: (result.stdout + "\n" + result.stderr).split(/\r?\n/).filter(Boolean).slice(-8),
  };
}

function buildAndVerifyGoodConsumer(tools, installed) {
  const runtimeProbe = write(publishedConsumer, "runtime-probe.mjs", [
    'import assert from "node:assert/strict";',
    'import { MoneyBadge, createMoneyLabel } from "@example/money";',
    'import schema from "@example/money/schema.json" with { type: "json" };',
    'assert.equal(createMoneyLabel(125), "$125.00");',
    'assert.equal(MoneyBadge({ label: "ready" }).type, "span");',
    'assert.equal(schema.title, "Money");',
    "",
  ].join("\n"));
  runConsumerNode(runtimeProbe);
  run(consumerTool(publishedConsumer, "tsc"), ["--project", "tsconfig.json"], publishedConsumer);
  const viteBuild = run(consumerTool(publishedConsumer, "vite"), ["build"], publishedConsumer);
  const assets = fs.readdirSync(path.join(publishedConsumer, "dist/assets"));
  const cssName = assets.find((name) => name.endsWith(".css"));
  assert.ok(cssName, "Vite output must contain the package stylesheet");
  assert.match(fs.readFileSync(path.join(publishedConsumer, "dist/assets", cssName), "utf8"), /money-badge/);
  const installedManifest = readJson(path.join(publishedConsumer, "node_modules/@example/money/package.json"));
  assert.equal(installedManifest.peerDependencies.react, "^" + tools.react);
  const consumerManifest = readJson(path.join(publishedConsumer, "package.json"));
  assert.ok(consumerManifest.dependencies?.[packageName], "consumer must declare the installed tarball dependency");
  record("installed packed browser package", {
    status: "passed",
    npmInstall: installed.status,
    nodeImport: "passed",
    typecheck: "passed",
    viteBuild: viteBuild.status,
    cssAsset: cssName,
    reactPeer: installedManifest.peerDependencies.react,
    sourceAliases: "none",
  });
}

function copyPackageForVariant(variant, versionSuffix) {
  const root = path.join(scratch, "variants", variant);
  const dist = path.join(root, "dist");
  fs.mkdirSync(dist, { recursive: true });
  const manifest = readJson(path.join(packageRoot, "package.json"));
  manifest.version = "0.1." + versionSuffix;
  jsonFile(root, "package.json", manifest);
  fs.cpSync(path.join(packageRoot, "dist"), dist, { recursive: true });
  return { root, manifest, dist };
}

function packVariant(name, versionSuffix, removePaths, editDeclaration) {
  const variant = copyPackageForVariant(name, versionSuffix);
  for (const relative of removePaths) fs.rmSync(path.join(variant.root, relative), { force: true });
  if (editDeclaration) {
    const declaration = path.join(variant.dist, "index.d.ts");
    fs.writeFileSync(declaration,
      'import type { DevOnlyMoney } from "@example/dev-only-types";\n' +
      "export type LeakedDevOnlyMoney = DevOnlyMoney;\n" +
      fs.readFileSync(declaration, "utf8"));
    variant.manifest.devDependencies = {
      ...variant.manifest.devDependencies,
      "@example/dev-only-types": "1.0.0",
    };
    jsonFile(variant.root, "package.json", variant.manifest);
  }
  const packed = pack(variant.root, path.join(variant.root, "tarball"), name);
  for (const relative of removePaths) {
    assert.ok(!packed.artifact.files.includes(relative), name + " tarball unexpectedly contains " + relative);
  }
  return packed;
}

function installVariant(tarball, tools) {
  const manifest = readJson(path.join(publishedConsumer, "package.json"));
  manifest.dependencies[packageName] = "file:" + tarball;
  manifest.dependencies.react = tools.react;
  jsonFile(publishedConsumer, "package.json", manifest);
  return run(npm, npmArgs(["install", "--no-package-lock"]), publishedConsumer);
}

function checkNegativeArtifacts(tools) {
  const devLeak = packVariant("dev-only-types-leak", "1", [], true);
  installVariant(devLeak.filename, tools);
  const devTypesResult = run(consumerTool(publishedConsumer, "tsc"), ["--project", "tsconfig.json"],
    publishedConsumer, [0, 1, 2]);
  const devTypesFailure = assertExpectedFailure(devTypesResult, /@example\/dev-only-types|TS2307|Cannot find module/i,
    "S053 declaration that imports a dev-only type dependency");
  record("S053 external declaration typecheck rejects dev-only dependency leak", {
    status: "passed",
    typecheckFailure: devTypesFailure,
  });

  const missingJavaScript = packVariant("missing-javascript", "2", ["dist/index.js"]);
  installVariant(missingJavaScript.filename, tools);
  const jsProbe = write(publishedConsumer, "missing-js-probe.mjs",
    'import { createMoneyLabel } from "@example/money";\nvoid createMoneyLabel;\n');
  const jsResult = runConsumerNode(jsProbe, [0, 1, 2]);
  const jsFailure = assertExpectedFailure(jsResult, /ERR_MODULE_NOT_FOUND|Cannot find module/i, "S054 missing JavaScript output");
  const viteJsResult = run(consumerTool(publishedConsumer, "vite"), ["build"], publishedConsumer, [0, 1, 2]);
  const viteJsFailure = assertExpectedFailure(viteJsResult, /@example\/money|failed to resolve|Could not resolve/i,
    "S054 Vite build with missing JavaScript output");
  record("S054 missing JavaScript artifact fails installed Node import and Vite", {
    status: "passed",
    nodeImportFailure: jsFailure,
    viteFailure: viteJsFailure,
  });

  const missingTypes = packVariant("missing-types", "3", ["dist/index.d.ts"]);
  installVariant(missingTypes.filename, tools);
  const typesResult = run(consumerTool(publishedConsumer, "tsc"), ["--project", "tsconfig.json"],
    publishedConsumer, [0, 1, 2]);
  const typesFailure = assertExpectedFailure(typesResult, /TS7016|TS2307|Could not find a declaration file|Cannot find module/i,
    "S054 missing declaration output");
  record("S054 missing declaration artifact fails installed TypeScript consumer", {
    status: "passed",
    typecheckFailure: typesFailure,
  });

  const missingSchema = packVariant("missing-schema-json", "4", ["dist/schema.json"]);
  installVariant(missingSchema.filename, tools);
  const schemaProbe = write(publishedConsumer, "missing-schema-probe.mjs",
    'import schema from "@example/money/schema.json" with { type: "json" };\nvoid schema;\n');
  const schemaNodeResult = runConsumerNode(schemaProbe, [0, 1, 2]);
  const schemaNodeFailure = assertExpectedFailure(schemaNodeResult, /ERR_MODULE_NOT_FOUND|Cannot find module/i,
    "S054 missing schema JSON Node import");
  const schemaTypesResult = run(consumerTool(publishedConsumer, "tsc"), ["--project", "tsconfig.json"],
    publishedConsumer, [0, 1, 2]);
  const schemaTypesFailure = assertExpectedFailure(schemaTypesResult, /TS2307|Cannot find module/i,
    "S054 missing schema JSON TypeScript import");
  const schemaViteResult = run(consumerTool(publishedConsumer, "vite"), ["build"], publishedConsumer, [0, 1, 2]);
  const schemaViteFailure = assertExpectedFailure(schemaViteResult, /schema\.json|@example\/money|failed to resolve|Could not resolve/i,
    "S054 Vite build with missing schema JSON");
  record("S054 missing schema JSON fails installed Node, TypeScript, and Vite consumers", {
    status: "passed",
    nodeImportFailure: schemaNodeFailure,
    typecheckFailure: schemaTypesFailure,
    viteFailure: schemaViteFailure,
  });

  const missingCss = packVariant("missing-css", "5", ["dist/styles.css"]);
  installVariant(missingCss.filename, tools);
  const cssViteResult = run(consumerTool(publishedConsumer, "vite"), ["build"], publishedConsumer, [0, 1, 2]);
  const cssViteFailure = assertExpectedFailure(cssViteResult, /styles\.css|@example\/money|failed to resolve|Could not resolve/i,
    "S054 Vite build with missing CSS asset");
  record("S054 missing CSS asset fails installed Vite consumer", {
    status: "passed",
    viteFailure: cssViteFailure,
  });
}

try {
  const tools = writeInitialWorkspace();
  createTarballs();
  const request = {
    kind: "add-package",
    packageId: "money",
    workspaceId: "money",
    name: packageName,
    root: "packages/money",
    blueprint: "browser",
    distribution: "publishable",
    examples: true,
    consumers: ["client"],
  };
  planAndApplyPackage(request, tools);
  authorBrowserConsumerFixture(tools);
  installGeneratedWorkspace();

  const generatedPack = pack(packageRoot, path.join(scratch, "generated-tarball"), "generated @example/money");
  for (const relative of ["dist/index.js", "dist/index.d.ts", "dist/schema.json", "dist/styles.css"]) {
    assert.ok(generatedPack.artifact.files.includes(relative), "packed package is missing " + relative);
  }
  record("generated npm tarball contains runtime, declaration, schema, and CSS outputs", {
    status: "passed",
    sha256: generatedPack.artifact.sha256,
    files: ["dist/index.js", "dist/index.d.ts", "dist/schema.json", "dist/styles.css"],
  });

  const installed = createPublishedConsumer(generatedPack.filename, tools);
  buildAndVerifyGoodConsumer(tools, installed);
  checkNegativeArtifacts(tools);
  verifyInstalledPublicApiAnalysis();
  passed = true;
  process.stdout.write("R3 package lifecycle evidence " + JSON.stringify(evidence) + "\n");
} finally {
  if (passed || !keepOnFailure) fs.rmSync(scratch, { recursive: true, force: true });
  else process.stderr.write("R3 package lifecycle scratch retained at " + scratch + "\n");
}
