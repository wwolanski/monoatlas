import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { assertIsolatedTemporaryRoot } from "../acceptance/isolated-scratch.mjs";
import { resolvePackageManager } from "../acceptance/package-manager.mjs";
import { repositoryModelConfig } from "../acceptance/fixtures/repository-model.mjs";
import { digest, readJson, verifyContents } from "./packed-artifacts.mjs";
import { reviewDeclarations } from "./public-api.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const npm = resolvePackageManager("npm");
const install = [...npm.args, "install", "--no-audit", "--no-fund", "--ignore-scripts",
  ...(process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : [])];
const nodeTypes = readJson(path.join(root, "package-lock.json")).packages["node_modules/@types/node"].version;
const expected = readJson(path.join(import.meta.dirname, "baselines/package-exports.json"));
const scratch = fs.mkdtempSync(path.join(assertIsolatedTemporaryRoot(), "monoatlas release-"));
const consumer = path.join(scratch, "external");
const directory = path.resolve(process.env.MONOATLAS_CANDIDATE_DIR ?? scratch);
const installed = path.join(consumer, "node_modules/@monoatlas");
const write = (file, contents) => fs.writeFileSync(path.join(consumer, file), contents);

function run(args, cwd = consumer) {
  const result = spawnSync(process.execPath, args, {
    cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 240_000,
    env: { ...process.env, NODE_PATH: "", NODE_OPTIONS: "" },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${args.join(" ")} failed\n${result.stdout}\n${result.stderr}`);
  if (result.stderr) process.stderr.write(result.stderr);
  assert.doesNotMatch(result.stderr, /externalized for browser compatibility/);
  return result.stdout;
}

function tool(file, ...args) {
  return run([path.join(root, "node_modules", file), ...args]);
}

function pack(name) {
  const source = path.join(root, "packages", name);
  // The root script already built both packages. Packing must not rebuild just one of them.
  const [metadata] = JSON.parse(run([...npm.args, "pack", "--ignore-scripts", "--json", "--pack-destination", directory], source));
  const filename = path.join(directory, metadata.filename);
  const bytes = pattern => metadata.files.reduce((total, item) => total + (pattern.test(item.path) ? item.size : 0), 0);
  const artifact = { name, version: metadata.version, filename: metadata.filename, sha256: digest(filename), size: metadata.size,
    declarations: bytes(/\.d\.m?ts$/), maps: bytes(/\.map$/) };
  console.log(artifact);
  console.log(tool("publint/src/cli.js", filename, "--strict"));
  // Both packages promise ESM only. ATTW prints per-entry NoResolution (Node 10) and
  // CJSResolvesToESM (Node 16 require) diagnostics for unsupported legacy consumers.
  console.log(tool("@arethetypeswrong/cli/dist/index.js", filename, "--profile", "esm-only", "--no-definitely-typed"));
  assert.equal(artifact.sha256, digest(filename));
  return { artifact, filename, source, files: metadata.files, name };
}

function checkImports(manifests) {
  assert.deepEqual(manifests.flatMap(manifest => Object.keys(manifest.exports)
    .map(key => manifest.name + key.slice(1))).sort(), Object.keys(expected).sort());
  const probe = (code, ...options) => run([...options, "--input-type=module", "-e", code]);
  const config = "@monoatlas/analyzer/eslint/config";
  const reject = reason => probe(`import assert from "node:assert/strict";
    await assert.rejects(import("${config}"), ${reason})`);
  reject(/config|repository|catalogVersion/i);
  fs.mkdirSync(path.join(consumer, ".monoatlas"));
  const file = ".monoatlas/config.yaml";
  fs.copyFileSync(path.join(installed, "analyzer/config.example.yaml"), path.join(consumer, file));
  for (const [specifier, modes] of Object.entries(expected)) {
    for (const [mode, names] of Object.entries(modes)) {
      const flags = mode === "browser" ? ["--conditions=browser"] : [];
      const actual = probe(`console.log(JSON.stringify(Object.keys(await import("${specifier}"))))`, ...flags);
      assert.deepEqual(JSON.parse(actual), names, `${specifier} (${mode})`);
    }
  }
  probe(`import assert from "node:assert/strict";
    import fs from "node:fs";
    import { observeRepositorySelection } from "@monoatlas/analyzer/workspace";
    fs.mkdirSync("selection-fixture");
    fs.writeFileSync("selection-fixture/.gitignore", "*.generated.ts\\n");
    fs.writeFileSync("selection-fixture/local.generated.ts", "export {};\\n");
    const selection = observeRepositorySelection("selection-fixture");
    assert.equal(selection.status, "filesystem");
    assert.equal(selection.classify("local.generated.ts").reason, "gitignore");
    assert.equal(observeRepositorySelection("selection-fixture", { respectGitignore: false }).classify("local.generated.ts").visible, true);
    fs.rmSync("selection-fixture", { recursive: true });`);
  write(file, JSON.stringify(repositoryModelConfig()));
  reject(/multi-owner/);
  probe(`import assert from "node:assert/strict";
    import { createConfig } from "@monoatlas/analyzer/eslint";
    import { loadConfig } from "@monoatlas/analyzer/config";
    assert.ok(Array.isArray(createConfig({ config: loadConfig(), applicationId: "storefront" })))`);
  assert.match(run([path.join(installed, "cli/bin/matlas.js"), "--help"]), /monoatlas|Usage|Commands/i);
}

function checkPackageFeatures() {
  const pkg = { id: "orders", workspaceId: "orders", root: "packages/orders", name: "@example/orders", capabilities: ["node"] };
  const config = repositoryModelConfig({ apps: [], servers: [], packages: [pkg], unmanaged: [] });
  const project = "packages/orders/tsconfig.json";
  config.tooling.typescript.projects = [project];
  config.tooling.typescript.manifest = ["packages/orders/src/**/*.ts"];
  config.tooling.tools.typecheck.projects = [project];
  write("package.json", JSON.stringify({ ...readJson(path.join(consumer, "package.json")), name: "package-feature-consumer", workspaces: ["packages/*"] }));
  run(["--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import fs from "node:fs";
    import path from "node:path";
    import { execFileSync } from "node:child_process";
    import { createRequire } from "node:module";
    import { analyzeRepository } from "@monoatlas/analyzer";
    import { authorRepositoryConfiguration, inspectRepositoryModelPath, renderPackageBlueprint } from "@monoatlas/analyzer/architecture";
    const config = ${JSON.stringify(config)};
    const { policy, files } = renderPackageBlueprint({
      name: "@example/orders", blueprint: "pure", distribution: "publishable", examples: true,
      policy: { enabled: true, layout: "feature-layered", features: {
        orders: { portsAndAdapters: true, portsAndAdaptersLayout: "directional" },
        billing: { portsAndAdapters: false, portsAndAdaptersLayout: null, publicEntries: ["types.ts"] },
        pricing: { portsAndAdapters: false, portsAndAdaptersLayout: null },
      } },
    });
    config.packages.orders.policy = policy;
    const authored = authorRepositoryConfiguration(config);
    assert.equal(authored.packages.orders.architecture.decisions.layout, "feature-layered");
    fs.writeFileSync(".monoatlas/config.yaml", JSON.stringify(authored));
    const write = (file, contents) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, contents);
    };
    for (const file of files) write("packages/orders/" + file.path, file.contents);
    const compiler = createRequire(import.meta.url).resolve("typescript/bin/tsc");
    execFileSync(process.execPath, [compiler, "-p", "packages/orders"]);
    const features = "packages/orders/src/features/";
    const port = features + "orders/application/ports/out/store.ts";
    const ids = ["API-012", "API-020", "API-021", "BOUNDARY-070", "BOUNDARY-071", "BOUNDARY-072",
      "STRUCTURE-009", "STRUCTURE-010", "STRUCTURE-011", "STRUCTURE-012", "STRUCTURE-013"];
    const check = async () => {
      const report = await analyzeRepository({ command: "repo", root: process.cwd() });
      assert.deepEqual(report.errors, []);
      return report.diagnostics.map(item => item.ruleId).filter(id => ids.includes(id)).sort();
    };
    assert.deepEqual(await check(), []);
    write(features + "orders/application/ports/out/repository-port.ts", "export interface RepositoryPort { read(): string }");
    write(features + "orders/application/open.ts",
      'import type { RepositoryPort } from "./ports/out/repository-port.js"; ' +
      'export function open(): RepositoryPort { return { read: () => "" }; } ' +
      'export async function connect(): Promise<RepositoryPort> { return open(); }');
    execFileSync(process.execPath, [compiler, "-p", "packages/orders"]);
    for (const operation of ["open", "connect"]) {
      write(features + "orders/index.ts", 'export { ' + operation + ' } from "./application/open.js";');
      assert.deepEqual(await check(), ["API-012"], operation + " exposes an outbound port");
    }
    write(port, "export interface Store { read(): string }");
    write(features + "orders/infrastructure/adapters/out/store.ts", "export const store = {};");
    write(features + "orders/domain/own.ts", 'import "../index.js";');
    write(features + "orders/domain/facade.ts", 'import "../../../index.js";');
    write(features + "pricing/index.ts", "export type Rate = number;");
    write(features + "orders/index.ts", 'export type { Rate } from "../pricing/index.js";');
    write(features + "unknown/domain/stray.ts", "export const stray = true;");
    write(features + "orders/helper.ts", 'import type { Price } from "../billing/domain/price.js";');
    write(features + "billing/domain/price.ts", "export type Price = number;");
    write(features + "billing/index.ts", "export {};");
    fs.unlinkSync(features + "billing/types.ts");
    assert.deepEqual(await check(), ids.filter(id => id !== "API-012").sort());
    const inspection = inspectRepositoryModelPath(authored, port);
    assert.ok(inspection.ruleApplications.some(app => app.ruleId === "STRUCTURE-009"));
  `]);
}

async function checkInstalledTestingSystemV3() {
  const fixture = path.join(consumer, "testing-system-fixture.mjs");
  fs.copyFileSync(path.join(root, "scripts/acceptance/fixtures/testing-system.mjs"), fixture);
  const { testingSystemFixture } = await import(pathToFileURL(fixture).href);
  const config = testingSystemFixture({ pythonVersion: "3.14.4", dotnetVersion: "10.0.0" });
  config.testingSystem.apiVersion = "monoatlas.testing-system/v3";
  config.testingSystem.vitestPolicy = {
    scope: "all-managed-vitest",
    execution: { pool: "forks", isolate: true, fileParallelism: true, sequenceConcurrent: false },
    nestedAnalysis: { matlasCheckMaxWorkers: 1 },
  };
  for (const suite of config.testingSystem.suites) {
    suite.executionPolicy = suite.runner === "vitest"
      ? { environmentProof: "project", maxWorkers: 1, maxConcurrency: 1, budget: null }
      : suite.runner === "external"
        ? null
        : { environmentProof: "none", maxWorkers: 1, maxConcurrency: null, budget: null };
  }
  const architecture = await import("@monoatlas/analyzer/architecture");
  const model = architecture.resolveRepositoryModel(config);
  const resolved = architecture.resolveTestingSystem(model, config.testingSystem);
  assert.equal(resolved.apiVersion, "monoatlas.testing-system/v3");
  assert.ok(resolved.suites.every((suite) => Object.hasOwn(suite, "executionPolicy")),
    "the installed resolver must retain the required v3 suite execution policy declarations");
  const required = resolved.suites.filter(({ runner }) => runner === "vitest");
  assert.ok(required.length > 0 && required.every(({ executionPolicy }) => executionPolicy?.maxWorkers === 1),
    "the installed package must resolve the Vitest worker cap from its v3 declaration");
  return { apiVersion: resolved.apiVersion, suites: resolved.suites.length, vitestWorkerCaps: required.map(({ id, executionPolicy }) => [id, executionPolicy.maxWorkers]) };
}

function checkRuntimeIsolation() {
  const dist = path.join(installed, "analyzer/dist");
  const clone = path.join(scratch, "relocated");
  fs.cpSync(path.dirname(dist), clone, { recursive: true });
  const asset = "features/architecture/domain/decision-catalog.json";
  const runtime = run(["--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import fs from "node:fs";
    import { describeAnalyzerRuntime } from "./node_modules/@monoatlas/analyzer/dist/features/repository/composition/operations/cache.js";
    import { computeAnalyzerSourceFingerprint } from
      "./node_modules/@monoatlas/analyzer/dist/features/repository/infrastructure/observation/analyzer-runtime.js";
    import { planningCatalogFingerprint } from
      "./node_modules/@monoatlas/analyzer/dist/features/changes/composition/planning-catalog.js";
    const errors = [];
    const { analyzer } = describeAnalyzerRuntime(errors);
    assert.deepEqual(errors, []);
    assert.match(analyzer.sourceFingerprint, /^[a-f0-9]{64}$/);
    const relocated = () => computeAnalyzerSourceFingerprint("../relocated/dist", "../relocated/package.json");
    assert.equal(relocated(), analyzer.sourceFingerprint);
    fs.appendFileSync("../relocated/dist/${asset}", " ");
    assert.notEqual(relocated(), analyzer.sourceFingerprint);
    const assets = [
      "${asset}", "features/analysis/infrastructure/adapters/in/provider-worker-adapter.js",
      "features/analysis/infrastructure/extensions/run-extension-check.mjs",
      "features/repository/infrastructure/observation/type-locality.mjs",
      ...["workspace-lint-worker", "workspace-client-lint-worker", "evidence-formatter",
          "oxlint-import-x-plugin", "oxlint-plugin", "server-effect-oxlint-plugin"]
        .map(name => "features/analysis/infrastructure/eslint/" + name + ".js"),
      ...["node-reporter", "vitest-attempt-reporter"]
        .map(name => "features/testing/infrastructure/runner/" + name + ".js"),
    ];
    for (const asset of assets) {
      const file = "../relocated/dist/" + asset;
      fs.renameSync(file, file + ".hidden");
      assert.throws(relocated, /Missing analyzer runtime input/);
      fs.renameSync(file + ".hidden", file);
    }
    console.log(JSON.stringify({ analyzer, planning: planningCatalogFingerprint() }));
  `]);
  const identity = JSON.parse(runtime);
  assert.ok(identity.planning);
  // A lightweight entry must not evaluate the ESLint adapter or the consumer extension.
  const eslint = path.join(consumer, "node_modules/eslint");
  const hidden = path.join(scratch, "disabled-eslint");
  fs.renameSync(eslint, hidden);
  write(".monoatlas/index.js", 'throw new Error("unexpected consumer extension load");');
  try {
    run(["--input-type=module", "-e", `
      import assert from "node:assert/strict";
      await import("@monoatlas/analyzer");
      await import("@monoatlas/analyzer/config");
      await assert.rejects(import("@monoatlas/analyzer/eslint"), { code: "ERR_MODULE_NOT_FOUND" });
    `]);
  } finally {
    fs.renameSync(hidden, eslint);
    fs.unlinkSync(path.join(consumer, ".monoatlas/index.js"));
  }
  return identity;
}

function checkConsumers() {
  const imports = mode => Object.entries(expected).filter(([, modes]) => modes[mode])
    .map(([specifier], i) => `import * as p${i} from "${specifier}"; console.log(p${i});`).join("\n");
  write("node.ts", imports("node") + `
    import { createDiagnostic, diagnosticsSummary } from "@monoatlas/analyzer/core";
    import type { TestingExecutionPolicy, TestingSystemV3Declaration } from "@monoatlas/analyzer/architecture";
    const executionPolicy: TestingExecutionPolicy = { environmentProof: "project", maxWorkers: 1, maxConcurrency: 1, budget: null };
    const testingSystemVersion: TestingSystemV3Declaration["apiVersion"] = "monoatlas.testing-system/v3";
    void executionPolicy;
    void testingSystemVersion;
    const input = { ruleId: "QUALITY-001", capability: "x", provider: { id: "p" }, message: "Test" };
    const count: number = diagnosticsSummary([createDiagnostic(input)]).errors;
    // @ts-expect-error Provider identity is a string.
    createDiagnostic({ ...input, provider: { id: 7 } });
    import { collectRuleDefinitions } from "@monoatlas/analyzer/registry";
    void collectRuleDefinitions;
  `);
  write("browser.ts", imports("browser") + `
    // @ts-expect-error Node-only registry operation.
    import type { collectRuleDefinitions } from "@monoatlas/analyzer/registry";
  `);
  const flags = ["--strict", "--target", "es2024", "--noEmit"];
  tool("typescript/bin/tsc", ...flags, "--module", "ESNext", "--moduleResolution", "bundler", "--customConditions", "browser", "browser.ts");
  write("index.html", '<script type="module" src="./browser.ts"></script>');
  const output = tool("vite/bin/vite.js", "build");
  assert.doesNotMatch(output, /externalized for browser compatibility/);
  for (const filename of fs.readdirSync(path.join(consumer, "dist/assets"))) {
    if (filename.endsWith(".js")) assert.doesNotMatch(fs.readFileSync(path.join(consumer, "dist/assets", filename), "utf8"), /__vite-browser-external/);
  }
  // The browser has no ambient Node declarations. A Node application supplies its
  // own pinned runtime types for signatures that expose fs, path, or child_process.
  run([...install, "--save-dev", "--save-exact", "@types/node@" + nodeTypes]);
  fs.copyFileSync(path.join(root, "scripts/acceptance/fixtures/installed-rule-controls.ts"), path.join(consumer, "rule-controls.ts"));
  tool("typescript/bin/tsc", ...flags, "--module", "NodeNext", "node.ts", "rule-controls.ts");
  write("owners.json", JSON.stringify(repositoryModelConfig()));
  run(["rule-controls.ts"]);
}

try {
  fs.mkdirSync(consumer);
  fs.mkdirSync(directory, { recursive: true });
  write("package.json", JSON.stringify({ private: true, type: "module" }));
  const pair = ["analyzer", "cli"].map(pack);
  run([...install, ...pair.map(item => item.filename)]);
  const manifests = pair.map(item => {
    assert.equal(digest(item.filename), item.artifact.sha256);
    return verifyContents(item, item.source, path.join(installed, item.name));
  });
  assert.equal(manifests[1].dependencies[manifests[0].name], manifests[0].version);
  checkImports(manifests);
  const identity = checkRuntimeIsolation();
  checkConsumers();
  checkPackageFeatures();
  const testingSystem = await checkInstalledTestingSystemV3();
  const reports = reviewDeclarations(consumer, manifests, process.argv.includes("--write-reports"));
  for (const item of pair) fs.writeFileSync(path.join(directory, item.name + "-files.json"), JSON.stringify(item.files));
  const receipt = { identity, consumer: { browserNodeTypes: false, nodeNextTypes: nodeTypes },
    installedTestingSystemV3: testingSystem, artifacts: pair.map(item => item.artifact), reports };
  fs.writeFileSync(path.join(directory, "distribution.json"), JSON.stringify(receipt, null, 2) + "\n");
  console.log("Verified packed ESM and browser consumers", receipt);
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
