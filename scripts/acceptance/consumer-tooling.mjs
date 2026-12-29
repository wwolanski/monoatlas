import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { packageArchive } from "./package-archive.mjs";
import { loadSeedConfiguration, updateSeedConfiguration } from "./fixtures/seeded-configuration.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-consumer-tooling-"));
const consumer = path.join(scratch, "consumer");
let configApi;
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const npmCacheArgs = process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "0" ? [] : ["--offline"];
let passed = false;

function run(executable, args, cwd = consumer, status = 0) {
  const result = spawnSync(executable, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 24 * 1024 * 1024,
    timeout: 180_000,
    env: { ...process.env, CI: "1", NO_COLOR: "1", npm_config_audit: "false", npm_config_fund: "false" },
  });
  if (result.error) throw result.error;
  assert.equal(result.status, status, `${executable} ${args.join(" ")}\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

function write(relativePath, contents) {
  const target = path.join(consumer, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
  return target;
}

function json(relativePath, value) {
  return write(relativePath, `${JSON.stringify(value, null, 2)}\n`);
}

function saveConfig(mutator) {
  return updateSeedConfiguration(configApi, consumer, mutator);
}

function addWorkspacePattern(manifest, pattern) {
  if (Array.isArray(manifest.workspaces)) {
    manifest.workspaces = [...new Set([...manifest.workspaces, pattern])];
    return;
  }
  const workspaces = manifest.workspaces && typeof manifest.workspaces === "object" ? manifest.workspaces : {};
  workspaces.packages = [...new Set([...(Array.isArray(workspaces.packages) ? workspaces.packages : []), pattern])];
  manifest.workspaces = workspaces;
}

function setRule(config, ruleId, controls) {
  config.tooling.rules[ruleId] = {
    enabled: true,
    severity: "error",
    options: {},
    exceptions: [],
    ...config.tooling.rules[ruleId],
    ...controls,
  };
}

function lint(cli, expectedStatus, args = []) {
  const result = JSON.parse(run(process.execPath, [cli, "lint", "--eslint-only", ...args, "--format", "json", "--full"], consumer, expectedStatus));
  assert.deepEqual(result.errors, [], "scoped ESLint acceptance must not pass when the provider fails");
  return result;
}

function assertImportProject(result, file, project) {
  const observations = result.execution.records.filter(({ ruleId, scope, status }) =>
    ruleId === "IMPORT-001" && status === "completed" && scope.coverage === "observed" && scope.paths.includes(file));
  assert.deepEqual(observations.map(({ executor }) => executor.project), [project],
    `IMPORT-001 must observe ${file} only through the selected source project`);
}

function diagnosticsAt(result, file, ruleId) {
  return result.diagnostics.filter(({ location, ruleId: actual }) => location?.file === file && actual === ruleId);
}

try {
  fs.mkdirSync(consumer);
  run("git", ["init", "--quiet"]);
  const seedCli = path.join(repository, "packages/cli/bin/matlas.js");
  run(process.execPath, [seedCli, "seed", "--feature", "orders", "--format", "json"]);

  const tarballs = ["analyzer", "cli"].map(name => packageArchive(name, scratch).filename);
  run(npm, ["install", ...npmCacheArgs, "--ignore-scripts", "--no-audit", "--no-fund", "--no-save", "--no-package-lock", ...tarballs]);
  configApi = createRequire(path.join(consumer, "package.json"))("@monoatlas/analyzer/config");
  const cli = path.join(consumer, "node_modules/@monoatlas/cli/bin/matlas.js");
  assert.ok(fs.existsSync(cli), "acceptance must execute the packed CLI from its installed consumer");
  const analyzerRequire = createRequire(path.join(consumer, "package.json"));
  const analyzerEntry = analyzerRequire.resolve("@monoatlas/analyzer");
  assert.ok(analyzerEntry.startsWith(path.join(consumer, "node_modules", "@monoatlas", "analyzer")),
    "native analysis must load from the packed analyzer installed in the consumer");

  const rootManifestPath = path.join(consumer, "package.json");
  const rootManifest = JSON.parse(fs.readFileSync(rootManifestPath, "utf8"));
  addWorkspacePattern(rootManifest, "client");
  addWorkspacePattern(rootManifest, "packages/*");
  fs.writeFileSync(rootManifestPath, `${JSON.stringify(rootManifest, null, 2)}\n`);
  const domain = "client/src/features/orders/domain";

  const hybridFile = `${domain}/check-engines.mjs`;
  const typedFile = `${domain}/check-typed-engine.ts`;
  const bindingSource = `${domain}/binding-source.ts`;
  const bindingConsumer = `${domain}/testing/check-bindings.ts`;
  write(bindingSource, "export const run = 1; export { run as default, run as class };\n");
  write(bindingConsumer, [
    'import { default as handler, class as kind, run as renamed } from "../binding-source.js";',
    "export const result = handler + kind + renamed;",
    "export const active = result > 0;",
  ].join("\n"));
  write(hybridFile, [
    "/* eslint-disable no-debugger, no-control-regex */",
    "debugger;",
    "const unused = 1;",
    "export const pattern = /[\\x00]/;",
  ].join("\n"));
  write(typedFile, "export function pending(): void { Promise.resolve(1); }\n");
  const originalConfig = loadSeedConfiguration(configApi, consumer);
  const originalConfigFiles = new Map(originalConfig.configurationMounts.filter(({ keys }) => keys.length > 0).map(({ file }) =>
    [file, fs.readFileSync(path.join(consumer, file), "utf8")]));
  const originalConfigIndex = fs.readFileSync(path.join(consumer, ".monoatlas/config.yaml"), "utf8");
  const originalExtension = fs.readFileSync(path.join(consumer, ".monoatlas/index.js"), "utf8");
  const extensionModule = ".monoatlas/rules/debugger.js";
  write(extensionModule, `export default {
    meta: { schema: [], messages: { debugger: "Remove the debugger statement." } },
    create(context) { return { DebuggerStatement(node) { context.report({ node, messageId: "debugger" }); } }; },
  };\n`);
  write(".monoatlas/index.js", `
    import { defineMessage, defineRepoExtension } from "@monoatlas/analyzer/extension";
    import rule from "./rules/debugger.js";
    const definition = defineMessage({ code: "CUSTOM-001", summary: "Source must not contain debugger statements.",
      reason: "Debugging statements interrupt client execution.", fix: "Remove the debugger statement.",
      configuration: { architecture: { status: "unmapped", effects: [], reason: "This is a repository syntax rule." },
        inputs: [{ path: ${JSON.stringify(hybridFile)}, role: "checker-facts", description: "Debugger statement syntax." }] },
      provider: "monoatlas-custom", executors: [{
        provider: "monoatlas-custom", integration: "custom-eslint-rule", rule: "monoatlas-custom/debugger",
        file: ${JSON.stringify(extensionModule)},
      }] });
    export default defineRepoExtension({ name: "test-oxlint-module", registry: { custom: { definition } },
      rules: { debugger: { ruleId: "CUSTOM-001", rule, files: [${JSON.stringify(hybridFile)}],
        oxlintModule: ${JSON.stringify(extensionModule)} } } });\n`);
  try {
    saveConfig((config) => {
      setRule(config, "API-023", { enabled: true, severity: "error", exceptions: [] });
      config.applications.client.rules["QUALITY-001"].options.maxLines = 2;
      config.tooling.tools.typecheck.enabled = false;
      config.tooling.tools.knip.enabled = false;
    });
    const checked = JSON.parse(run(process.execPath, [cli, "check", "--owner", "client", "--format", "json", "--full"], consumer, 1));
    assert.deepEqual(checked.errors, []);
    const aliases = diagnosticsAt(checked, bindingConsumer, "API-023");
    assert.equal(aliases.length, 1, "only the optional alias should be reported");
    assert.match(aliases[0].message, /run.*renamed/);
    assert.deepEqual(diagnosticsAt(checked, bindingConsumer, "QUALITY-001").map(item => item.measured?.value), [3],
      "production files under a testing folder must be measured");
    assert.equal(diagnosticsAt(checked, hybridFile, "no-debugger")[0]?.provider.id, "oxlint");
    assert.equal(diagnosticsAt(checked, hybridFile, "QUALITY-002")[0]?.evidence.engine, "oxlint");
    assert.equal(diagnosticsAt(checked, hybridFile, "no-unused-vars")[0]?.evidence.engine, "oxlint");
    assert.equal(diagnosticsAt(checked, hybridFile, "CUSTOM-001")[0]?.evidence.engine, "oxlint");
    const [promiseDiagnostic] = diagnosticsAt(checked, typedFile, "TYPESCRIPT-001");
    assert.equal(promiseDiagnostic?.evidence.messageId, "floatingVoid");
    assert.ok(promiseDiagnostic.evidence.suggestions?.length, "typed lint must preserve ESLint suggestions after native detection");
    assert.ok(checked.execution.records.some(({ executor, status, scope }) =>
      executor.provider === "oxlint" && status === "completed" && scope.paths.includes(hybridFile)));
    assert.ok(checked.execution.records.some(({ executor, status, scope }) =>
      executor.provider === "oxlint" && status === "completed" && scope.paths.includes(typedFile)));
  } finally {
    fs.rmSync(path.join(consumer, bindingConsumer));
    fs.rmSync(path.join(consumer, bindingSource));
    fs.rmSync(path.join(consumer, hybridFile));
    fs.rmSync(path.join(consumer, typedFile));
    fs.rmSync(path.join(consumer, extensionModule));
    write(".monoatlas/index.js", originalExtension);
    write(".monoatlas/config.yaml", originalConfigIndex);
    for (const [relative, contents] of originalConfigFiles) write(relative, contents);
  }

  // Both repair paths must work through the executable installed from npm pack.
  const autofixPath = `${domain}/autofix.mjs`;
  const autofixSource = "export function enabled(value) { if (!!value) return true; return false; }\n";
  write(autofixPath, autofixSource);
  lint(cli, 1);
  assert.equal(fs.readFileSync(path.join(consumer, autofixPath), "utf8"), autofixSource,
    "ordinary lint must leave sources unchanged");
  const fixed = JSON.parse(run(process.execPath, [cli, "lint", "--fix", "--format", "json", "--full"], consumer));
  assert.deepEqual(fixed.errors, []);
  assert.equal(fs.readFileSync(path.join(consumer, autofixPath), "utf8"), autofixSource.replace("!!value", "value"));
  assert.ok(fixed.execution.records.some(({ executor, scope }) =>
    executor.provider === "oxlint" && scope.paths.includes(autofixPath)));
  assert.equal(fixed.freshness.status, "current", "autofix must report against the written sources");
  assert.equal(JSON.parse(run(process.execPath, [cli, "lint", "--fix", "--format", "json", "--full"], consumer)).evidenceFingerprint,
    fixed.evidenceFingerprint,
    "a second autofix must be idempotent");

  // QUALITY-002 exercises a real regex through the packed ESLint integration.
  const control = `${domain}/control-regex.mjs`;
  const ordinary = `${domain}/ordinary-regex.mjs`;
  const excepted = `${domain}/excepted-regex.mjs`;
  write(control, 'export const matcher = /[\\x00-\\x1f]/;\n');
  write(ordinary, 'export const matcher = /[a-z]+/;\n');
  write(excepted, 'export const matcher = /[\\x00-\\x1f]/;\n');
  saveConfig((config) => setRule(config, "QUALITY-002", { enabled: true, severity: "error", exceptions: [] }));
  const qualityError = lint(cli, 1);
  assert.deepEqual(diagnosticsAt(qualityError, control, "QUALITY-002").map(({ severity }) => severity), ["error"]);
  assert.deepEqual(diagnosticsAt(qualityError, ordinary, "QUALITY-002"), [], "ordinary regexes must not trigger QUALITY-002");
  write(autofixPath, autofixSource);
  const remaining = lint(cli, 1, ["--fix"]);
  assert.equal(diagnosticsAt(remaining, control, "QUALITY-002").length, 1,
    "an unfixable error must retain a failing exit code after autofix");
  assert.equal(fs.readFileSync(path.join(consumer, autofixPath), "utf8"), autofixSource.replace("!!value", "value"));

  saveConfig((config) => setRule(config, "QUALITY-002", { enabled: false }));
  assert.deepEqual(diagnosticsAt(lint(cli, 0), control, "QUALITY-002"), [], "disabled QUALITY-002 must not report");
  saveConfig((config) => setRule(config, "QUALITY-002", { enabled: true, severity: "warning", exceptions: [excepted] }));
  const qualityWarning = lint(cli, 0);
  assert.deepEqual(diagnosticsAt(qualityWarning, excepted, "QUALITY-002"), [], "the configured path exception must suppress the matching file");
  assert.deepEqual(diagnosticsAt(qualityWarning, control, "QUALITY-002").map(({ severity }) => severity), ["warning"]);
  const inspectedQuality = JSON.parse(run(process.execPath, [cli, "inspect-rule", "QUALITY-002", "--format", "json", "--full"]));
  assert.equal(inspectedQuality.rule.id, "QUALITY-002");
  assert.equal(inspectedQuality.rule.provider, "eslint");
  assert.ok(inspectedQuality.rule.executors.some(({ rule }) => rule === "no-control-regex"),
    "public rule inspection must expose the actual ESLint no-control-regex executor");

  // IMPORT-001 reads compiler options from the selected TypeScript program.
  const importRoot = `${domain}/import-extensions`;
  const allowedTs = `${importRoot}/allowed.mts`;
  const emittedMjs = `${importRoot}/emitted.mts`;
  const missing = `${importRoot}/missing.mts`;
  write(`${importRoot}/source.mts`, "export const value = 1;\n");
  write(allowedTs, 'import { value } from "./source.mts";\nexport { value };\n');
  write(emittedMjs, 'import { value } from "./source.mjs";\nexport { value };\n');
  write(missing, 'import { value } from "./source";\nexport { value };\n');
  json("client/tsconfig.accept-allow-ts-extensions.json", {
    compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true,
      noEmit: true, allowImportingTsExtensions: true },
    include: ["src/features/orders/domain/import-extensions/**/*.mts"],
  });
  saveConfig((config) => { config.tooling.typescript.projects = ["client/tsconfig.accept-allow-ts-extensions.json"]; });
  const allowedResult = lint(cli, 1);
  assertImportProject(allowedResult, allowedTs, "client/tsconfig.accept-allow-ts-extensions.json");
  assert.deepEqual(diagnosticsAt(allowedResult, allowedTs, "IMPORT-001"), [],
    "the selected program allows a relative .mts import");
  assert.deepEqual(diagnosticsAt(allowedResult, emittedMjs, "IMPORT-001"), [],
    "the emitted .mjs suffix remains valid by default");
  assert.equal(diagnosticsAt(allowedResult, missing, "IMPORT-001").length, 1,
    "an extensionless relative import remains invalid");

  json("client/tsconfig.accept-emitted-extensions.json", {
    compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, noEmit: true },
    include: ["src/features/orders/domain/import-extensions/**/*.mts"],
  });
  saveConfig((config) => { config.tooling.typescript.projects = ["client/tsconfig.accept-emitted-extensions.json"]; });
  const emittedOnlyResult = lint(cli, 1);
  assertImportProject(emittedOnlyResult, allowedTs, "client/tsconfig.accept-emitted-extensions.json");
  assert.equal(diagnosticsAt(emittedOnlyResult, allowedTs, "IMPORT-001").length, 1,
    "the .mts suffix is rejected when the selected program does not enable allowImportingTsExtensions");
  assert.deepEqual(diagnosticsAt(emittedOnlyResult, emittedMjs, "IMPORT-001"), []);

  // Native public analysis resolves a JSON dependency reachable from a
  // publishable declaration surface under both browser and Node conditions.
  const contract = "packages/contracts";
  json(`${contract}/package.json`, {
    name: "@example/contracts",
    version: "1.0.0",
    type: "module",
    types: "dist/index.d.ts",
    exports: { ".": { types: "./dist/index.d.ts", default: "./dist/index.js" } },
  });
  write(`${contract}/dist/index.d.ts`, 'import type Assets from "../assets/game-languages.json";\nexport type Language = keyof typeof Assets;\n');
  json(`${contract}/tsconfig.json`, {
    compilerOptions: { strict: true, noEmit: true, module: "NodeNext", moduleResolution: "NodeNext", types: [] },
    include: ["src/**/*.ts", "tests/**/*.ts"],
  });
  write(`${contract}/src/index.ts`, 'export type { Language } from "./language.types.js";\n');
  write(`${contract}/src/language.types.ts`, "export type Language = string;\n");
  write(`${contract}/assets/game-languages.json`, '{"en":{"name":"English"}}\n');
  saveConfig((config) => {
    config.tooling.typescript.projects.push(`${contract}/tsconfig.json`);
    config.workspaces.contracts = { root: contract, manifest: `${contract}/package.json` };
    config.packages.contracts = {
      workspaceId: "contracts",
      name: "@example/contracts",
      capabilities: ["browser", "node"],
      architecture: {
        extensions: { "package-policy": true, "source-lint": true, "public-imports": true },
        decisions: {
          facade: null, portable: null,
          layout: "flat",
          layers: { domain: "src/domain", application: "src/application", infrastructure: "src/infrastructure",
            ui: "src/ui", composition: "src/composition" },
          "source-entrypoints": [],
          "allowed-dependencies": null,
          contract: { kind: "contracts", distribution: "publishable", entries: {
            ".": { source: "src/index.ts", capabilities: ["browser", "node"], kind: "types" },
          } },
        },
      },
    };
    const testingSystem = config.testingSystem;
    const packageOwner = "package:contracts";
    testingSystem.owners.push({ owner: packageOwner, sourceRoots: ["src"], testRoot: "tests", management: "unmanaged",
      reason: "Declaration dependency acceptance probe; the package test suite has not yet been declared." });
    for (const tool of ["eslint", "typecheck", "knip"]) config.tooling.tools[tool].enabled = false;
  });
  const { analyzeRepository } = await import(pathToFileURL(analyzerEntry).href);

  // Public API checks must follow a composition export through wrappers and
  // object surfaces to the private adapter. API-025 independently checks that
  // a public Composition operation leaves multi-step work in Application.
  const architectureFeature = "client/src/features/orders";
  const architectureEntry = `${architectureFeature}/index.ts`;
  const architectureComposition = `${architectureFeature}/composition/public-api.ts`;
  const adapters = `${architectureFeature}/infrastructure/adapters.ts`;
  write(adapters, `export async function loadFont(font: string): Promise<string> { return font; }
export async function saveAnnotation(value: string): Promise<void> { void value; }
export interface FontAdapterOptions { cacheKey: string }
`);
  write(architectureComposition, `import { loadFont, saveAnnotation } from "../infrastructure/adapters.js";
import type { FontAdapterOptions } from "../infrastructure/adapters.js";

export function loadFontWrapper(font: string) { return loadFont(font); }
export const annotationAdapters = Object.freeze({ load: loadFont, save: saveAnnotation });
export function createAnnotationAdapters() { return { load: loadFont, save: saveAnnotation }; }
export type PublicFontOptions = FontAdapterOptions;
export function loadWithPrivateSignature(...args: Parameters<typeof loadFont>): ReturnType<typeof loadFont> {
  return loadFont(...args);
}
export async function submitAnnotation(input: { font: string; value: string }) {
  await loadFont(input.font);
  await saveAnnotation(input.value);
}
`);
  write(architectureEntry, `export {
  loadFontWrapper,
  annotationAdapters,
  createAnnotationAdapters,
  type PublicFontOptions,
  loadWithPrivateSignature,
  submitAnnotation,
} from "./composition/public-api.js";
export { createAnnotation } from "./composition/create-annotation.js";
`);
  write(`${architectureFeature}/application/create-annotation.ts`, `export interface AnnotationStore { save(value: string): Promise<void> }
export interface FontLoader { load(font: string): Promise<string> }
export function createAnnotationUseCase(dependencies: { store: AnnotationStore; fonts: FontLoader }) {
  return async function createAnnotation(input: { font: string; value: string }) {
    await dependencies.fonts.load(input.font);
    await dependencies.store.save(input.value);
  };
}
`);
  write(`${architectureFeature}/composition/create-annotation.ts`, `import { createAnnotationUseCase } from "../application/create-annotation.js";
import { loadFont, saveAnnotation } from "../infrastructure/adapters.js";
export const createAnnotation = createAnnotationUseCase({
  fonts: { load: loadFont },
  store: { save: saveAnnotation },
});
`);
  saveConfig((config) => {
    setRule(config, "API-001", { enabled: true, severity: "error", exceptions: [] });
    setRule(config, "API-025", { enabled: true, severity: "error", exceptions: [] });
  });
  const architectureAnalysis = await analyzeRepository({ root: consumer, command: "check" });
  assert.deepEqual(architectureAnalysis.errors.filter(({ stage }) => stage === "configuration"), [],
    "the installed analyzer must accept the public API and Composition rule controls");
  const warmArchitectureAnalysis = await analyzeRepository({ root: consumer, command: "check" });
  const comparableArchitectureDiagnostics = (result) => result.diagnostics
    .filter(({ ruleId }) => ruleId === "API-001" || ruleId === "API-025")
    .map(({ ruleId, location, message, evidence }) => ({ ruleId, location, message, evidence }));
  assert.deepEqual(comparableArchitectureDiagnostics(warmArchitectureAnalysis), comparableArchitectureDiagnostics(architectureAnalysis),
    "repeated analysis with a warm facts cache must preserve the same architectural evidence");
  const architectureDiagnostics = (ruleId, symbol) => architectureAnalysis.diagnostics.filter((item) =>
    item.ruleId === ruleId && new RegExp(`\\b${symbol}\\b`).test(`${item.message} ${JSON.stringify(item.evidence ?? {})}`));
  for (const symbol of ["loadFontWrapper", "annotationAdapters", "createAnnotationAdapters", "PublicFontOptions", "loadWithPrivateSignature"]) {
    assert.ok(architectureDiagnostics("API-001", symbol).length,
      `API-001 must trace ${symbol} to its private infrastructure adapter through the installed package`);
  }
  assert.ok(architectureDiagnostics("API-025", "submitAnnotation").length,
    "API-025 must report a public Composition operation that sequences two infrastructure calls");
  assert.deepEqual(architectureDiagnostics("API-025", "createAnnotation"), [],
    "a public Composition value configured from an Application use case and injected adapters is valid");
  assert.deepEqual(architectureDiagnostics("API-001", "createAnnotation"), [],
    "a ready Application operation must not be classified as a direct infrastructure export");

  saveConfig((config) => setRule(config, "API-001", { enabled: false }));
  const disabledPrivacy = await analyzeRepository({ root: consumer, command: "check" });
  assert.deepEqual(disabledPrivacy.diagnostics.filter(({ ruleId }) => ruleId === "API-001"), [],
    "disabling API-001 suppresses only its own public infrastructure findings");
  assert.ok(disabledPrivacy.diagnostics.some((item) => item.ruleId === "API-025" &&
    /\bsubmitAnnotation\b/.test(`${item.message} ${JSON.stringify(item.evidence ?? {})}`)),
  "API-025 remains independently active when API-001 is disabled");
  saveConfig((config) => setRule(config, "API-001", { enabled: true, exceptions: [architectureEntry] }));
  const exceptedPrivacy = await analyzeRepository({ root: consumer, command: "check" });
  assert.deepEqual(exceptedPrivacy.diagnostics.filter(({ ruleId, location }) => ruleId === "API-001" &&
    location?.file === architectureEntry), [], "an API-001 path exception suppresses its matching public entry");
  assert.ok(exceptedPrivacy.diagnostics.some((item) => item.ruleId === "API-025" &&
    /\bsubmitAnnotation\b/.test(`${item.message} ${JSON.stringify(item.evidence ?? {})}`)),
  "an API-001 exception does not suppress the independent Composition requirement");
  saveConfig((config) => setRule(config, "API-001", { enabled: true, exceptions: [] }));

  for (const ruleId of ["API-001", "API-025"]) {
    const inspection = JSON.parse(run(process.execPath, [cli, "inspect-rule", ruleId, "--format", "json", "--full"]));
    assert.equal(inspection.rule.id, ruleId);
    assert.ok(inspection.rule.reason && inspection.rule.fix,
      `${ruleId} installed inspection must explain the architectural requirement and a repair`);
  }

  const analysis = await analyzeRepository({ root: consumer, command: "check" });
  assert.deepEqual(analysis.errors.filter(({ stage }) => stage === "configuration"), []);
  assert.deepEqual(analysis.errors.filter(({ stage, owner }) => stage === "type-locality" && owner?.packageId === "contracts"), []);
  assert.deepEqual(analysis.errors.filter(({ stage }) => stage === "package-contract-declarations"), [],
    "the declaration provider must finish without parse, read or resolution errors");
  assert.deepEqual(analysis.errors.filter(({ code }) => code === "missing-type-dependency"), [],
    "native analyzeRepository must not report a missing type dependency for package-local JSON");
  assert.deepEqual(analysis.diagnostics.filter(({ ruleId, location }) => ruleId === "DEPS-016" &&
    location?.file === `${contract}/dist/index.d.ts`), []);
  assert.equal(analysis.graph.packageContractFacts.declarationEntries.length, 2,
    "the selected publishable contract must produce browser and Node declaration entries");
  for (const host of ["browser", "node"]) {
    assert.ok(analysis.graph.packageContractFacts.declarationEdges.some((edge) => edge.host === host && edge.surfaceWorkspaceId === "contracts" &&
      edge.specifier === "../assets/game-languages.json" && edge.status === "resolved"),
    `the ${host} declaration surface must record the resolved JSON dependency`);
  }

  // An explicit package Vitest plan supplies source-loader evidence only for
  // its test entrypoints, without granting production artifact availability.
  const vitestVersion = analyzerRequire("vitest/package.json").version;
  const packageManifest = JSON.parse(fs.readFileSync(path.join(consumer, contract, "package.json"), "utf8"));
  packageManifest.scripts = { test: "vitest run --config vitest.config.js" };
  packageManifest.devDependencies = { vitest: vitestVersion };
  json(`${contract}/package.json`, packageManifest);
  write(`${contract}/vitest.config.js`, 'export default { test: { environment: "node", include: ["tests/**/*.unit.test.ts"] } };\n');
  write(`${contract}/tests/fixture.ts`, "export const value = 42;\n");
  const packageTest = `${contract}/tests/src/value.unit.test.ts`;
  write(packageTest, 'import { expect, test } from "vitest";\nimport { value } from "../fixture.js";\ntest("loads the source peer", () => expect(value).toBe(42));\n');
  const supportHelper = `${contract}/tests/support-helper.ts`;
  write(supportHelper, 'import { value } from "./fixture.js";\nexport { value };\n');
  const productionPeer = `${contract}/src/production.ts`;
  write(productionPeer, 'import { value } from "../tests/fixture.js";\nexport { value };\n');
  saveConfig((config) => {
    config.tooling.paths.packages = "packages";
    config.tooling.testing.packages = [{ path: contract, source: "src", tests: "tests", environment: "node", coverage: "none" }];
    const testingSystem = config.testingSystem;
    const packageOwner = testingSystem.owners.find(({ owner }) => owner === "package:contracts");
    packageOwner.management = "managed";
    packageOwner.reason = null;
    const clientUnitTemplate = testingSystem.suites.find(({ owner, kind }) =>
      owner === "application:client" && kind === "unit");
    assert.ok(clientUnitTemplate, "the seeded client owner must declare a unit suite");
    const clientUnitSuite = structuredClone(clientUnitTemplate);
    clientUnitSuite.id = "contracts-unit";
    clientUnitSuite.owner = packageOwner.owner;
    clientUnitSuite.cwd = contract;
    clientUnitSuite.config = `${contract}/vitest.config.js`;
    clientUnitSuite.files = { include: [`${contract}/tests/**/*.unit.test.ts`], exclude: [] };
    clientUnitSuite.coverage = { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] };
    testingSystem.suites.push(clientUnitSuite);
    const requiredVariants = clientUnitSuite.variants.filter(({ required }) => required).map(({ id }) => id);
    assert.ok(requiredVariants.length, "the cloned unit suite must retain required variants");
    const clientGates = testingSystem.gates.filter(({ scopeOwners, requiredSuites }) =>
      scopeOwners.includes(clientUnitTemplate.owner) && requiredSuites.some(({ suite }) => suite === clientUnitTemplate.id));
    assert.ok(clientGates.length, "a seeded gate must require the client unit suite for the client owner");
    for (const gate of clientGates) {
      gate.scopeOwners.push(packageOwner.owner);
      gate.requiredSuites.push({ suite: clientUnitSuite.id, variants: requiredVariants });
    }
  });
  const { loadConfig } = await import(pathToFileURL(analyzerRequire.resolve("@monoatlas/analyzer/config")).href);
  const { createConfig, ESLint } = await import(pathToFileURL(analyzerRequire.resolve("@monoatlas/analyzer/eslint")).href);
  const packageLint = new ESLint({ cwd: consumer, overrideConfigFile: true, overrideConfig: createConfig({
    config: loadConfig(consumer), packageId: "contracts", typescriptProject: null, clientRuntime: false,
  }) });
  const effectiveTestLint = await packageLint.calculateConfigForFile(path.join(consumer, packageTest));
  assert.equal(effectiveTestLint.rules["vitest/no-conditional-expect"][0], 2,
    "the selected package retains its own Vitest rules after ownership scoping");
  run(npm, ["test", "--workspace", "@example/contracts"]);
  const packagePlan = await analyzeRepository({ root: consumer, command: "repo" });
  const peerEdge = (result, file) => result.graph.edges.find((edge) => edge.path === file && edge.host === "node" && edge.specifier.endsWith("fixture.js"));
  assert.equal(peerEdge(packagePlan, packageTest)?.status, "resolved");
  assert.equal(peerEdge(packagePlan, packageTest)?.sourceTarget, `${contract}/tests/fixture.ts`);
  for (const file of [supportHelper, productionPeer]) {
    assert.notEqual(peerEdge(packagePlan, file)?.status, "resolved", `${file} must not inherit a Vitest entrypoint loader`);
    assert.ok(peerEdge(packagePlan, file), "the negative case must be observed rather than omitted");
  }
  saveConfig((config) => {
    config.tooling.testing.packages = null;
    const testingSystem = config.testingSystem;
    const packageOwner = testingSystem.owners.find(({ owner }) => owner === "package:contracts");
    packageOwner.management = "unmanaged";
    packageOwner.reason = "Negative source-loader acceptance probe after removing the explicit package test plan; the retained test body is not a declared suite.";
    testingSystem.suites = testingSystem.suites.filter(({ id }) => id !== "contracts-unit");
    for (const gate of testingSystem.gates) {
      gate.scopeOwners = gate.scopeOwners.filter((owner) => owner !== packageOwner.owner);
      gate.requiredSuites = gate.requiredSuites.filter(({ suite }) => suite !== "contracts-unit");
    }
  });
  const noPackagePlan = await analyzeRepository({ root: consumer, command: "repo" });
  assert.ok(peerEdge(noPackagePlan, packageTest));
  assert.notEqual(peerEdge(noPackagePlan, packageTest).status, "resolved",
    "a manifest Vitest command alone does not replace an explicit managed test plan");

  // A primary Node test command with tsx and an explicit entrypoint grants
  // source-loader evidence only to that selected test file.
  const tsxVersion = "4.23.15";
  packageManifest.scripts = { test: "node --import tsx --test tests/src/primary.unit.test.ts" };
  packageManifest.devDependencies = { tsx: tsxVersion };
  json(`${contract}/package.json`, packageManifest);
  const primaryNodeTest = `${contract}/tests/src/primary.unit.test.ts`;
  write(primaryNodeTest, 'import assert from "node:assert/strict";\nimport test from "node:test";\nimport { value } from "../fixture.js";\ntest("loads the source peer through the installed tsx loader", () => assert.equal(value, 42));\n');
  const excludedNodeTest = `${contract}/tests/ignored/excluded.unit.test.ts`;
  write(excludedNodeTest, 'import { value } from "../fixture.js";\nvoid value;\n');

  // Install the runner declared by the workspace itself so the runtime proof
  // uses the same package resolution an installed consumer would use.
  run(npm, ["install", ...npmCacheArgs, "--ignore-scripts", "--no-audit", "--no-fund", "--no-save", "--no-package-lock"]);
  const packageRequire = createRequire(path.join(consumer, contract, "package.json"));
  const installedTsx = packageRequire.resolve("tsx/package.json");
  assert.ok(installedTsx.startsWith(path.join(consumer, "node_modules")),
    "the loader must resolve from the installed consumer workspace");
  assert.equal(packageRequire("tsx/package.json").version, tsxVersion,
    "the runtime proof must identify the exact installed tsx loader version");
  run(npm, ["test", "--workspace", "@example/contracts"]);
  const tsxPlan = await analyzeRepository({ root: consumer, command: "repo" });
  assert.equal(peerEdge(tsxPlan, primaryNodeTest)?.status, "resolved",
    "the explicit primary Node test entrypoint receives tsx source-loader resolution");
  assert.equal(peerEdge(tsxPlan, primaryNodeTest)?.sourceTarget, `${contract}/tests/fixture.ts`);
  for (const file of [excludedNodeTest, supportHelper, productionPeer]) {
    assert.notEqual(peerEdge(tsxPlan, file)?.status, "resolved",
      `${file} must not inherit the primary test entrypoint's tsx loader`);
    assert.ok(peerEdge(tsxPlan, file), `${file} must be observed as a negative resolver case`);
  }

  // The same source import under plain node --test must continue to require
  // an emitted .js artifact.
  packageManifest.scripts = { test: "node --test tests/src/primary.unit.test.ts" };
  json(`${contract}/package.json`, packageManifest);
  const nativeNodeTestPlan = await analyzeRepository({ root: consumer, command: "repo" });
  assert.notEqual(peerEdge(nativeNodeTestPlan, primaryNodeTest)?.status, "resolved",
    "plain node --test does not receive the tsx source-loader fallback");
  assert.ok(peerEdge(nativeNodeTestPlan, primaryNodeTest),
    "plain node --test must retain an observed import edge");
  packageManifest.scripts = { test: "node --import tsx --test tests/src/primary.unit.test.ts" };
  json(`${contract}/package.json`, packageManifest);
  const restoredTsxPlan = await analyzeRepository({ root: consumer, command: "repo" });
  assert.equal(peerEdge(restoredTsxPlan, primaryNodeTest)?.status, "resolved",
    "rechecking the same importer after plain node --test restores only its declared tsx context");

  passed = true;
  console.log("consumer-tooling installed-consumer acceptance passed");
} finally {
  if (passed) fs.rmSync(scratch, { recursive: true, force: true });
}
