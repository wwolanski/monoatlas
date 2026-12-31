import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assignIsolatedPlaywrightPort } from "./fixtures/playwright-port.mjs";
import { assertSeedProviderOutcome } from "./fixtures/seed-provider-outcome.mjs";
import { packageArchive } from "./package-archive.mjs";
import { loadSeedConfiguration, writeSeedConfiguration } from "./fixtures/seeded-configuration.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-react-acceptance-"));
let consumer = path.join(scratch, "consumer");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
fs.mkdirSync(consumer);
let passed = false;
function run(executable, args, cwd = consumer, status = 0) {
  const result = spawnSync(executable, args, { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024,
    timeout: 180_000, env: { ...process.env, CI: "1", NO_COLOR: "1" } });
  if (result.error) throw result.error;
  const acceptedStatuses = Array.isArray(status) ? status : [status];
  assert.ok(acceptedStatuses.includes(result.status), `${executable} ${args.join(" ")} exited ${result.status}; expected ${acceptedStatuses.join(" or ")}\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}
const localCli = path.join(repository, "packages/cli/bin/matlas.js");
let cli = localCli;
const command = (args, status = 0) => JSON.parse(run(process.execPath, [cli, ...args, "--format", "json", "--full"], consumer, status));
const analyze = (args = ["check"], status = 0) => {
  const result = command(args, status);
  assert.deepEqual(result.errors, []);
  return result;
};
const clean = (projections, operations = []) => {
  const result = analyze();
  assertSeedProviderOutcome(result, { root: consumer, projections, operations });
  return result;
};
const write = (name, contents) => fs.writeFileSync(path.join(consumer, name), contents);

try {
  run("git", ["init", "--quiet"]);
  const localArchitecture = await import("@monoatlas/analyzer/architecture");
  const designFile = path.join(scratch, "react-design.json");
  fs.writeFileSync(designFile, JSON.stringify(localArchitecture.createSeedDesign({ featureNames: ["orders"], selection: { starters: true } })));
  const preview = command(["seed", "--design", designFile, "--dry-run"]);
  assert.deepEqual(fs.readdirSync(consumer), [".git"]);
  const seed = command(["seed", "--design", designFile]);
  await assignIsolatedPlaywrightPort(path.join(consumer, "client"));
  assert.equal(seed.design.apiVersion, "monoatlas.seed-design/v2");
  assert.deepEqual(seed.projection, preview.projection);
  assert.equal(fs.existsSync(path.join(consumer, "node_modules")), false);
  console.log("PASS React seed and dry-run agree; dependencies are not installed implicitly");

  const tarballs = ["analyzer", "cli"].map(name => packageArchive(name, scratch).filename);
  // Install the consumer's pinned stack and the current unpublished packages.
  // --no-save preserves the generated manifest; no symlink to workspace node_modules.
  run(npm, ["install", "--no-audit", "--no-fund", "--no-save", "--no-package-lock",
    ...(process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []), ...tarballs]);
  cli = path.join(consumer, "node_modules/@monoatlas/cli/bin/matlas.js");
  const publicAnalysis = analyze();
  assertSeedProviderOutcome(publicAnalysis, { root: consumer, projections: [seed.projection] });
  const consumerRequire = createRequire(path.join(consumer, "package.json"));
  const analyzerEntry = consumerRequire.resolve("@monoatlas/analyzer/extension");
  const analyzerRoot = path.resolve(path.dirname(analyzerEntry), "../..");
  const extensionWorker = path.join(analyzerRoot, "dist/features/analysis/infrastructure/extensions/run-extension-check.mjs");
  const architectureApi = await import(pathToFileURL(consumerRequire.resolve("@monoatlas/analyzer/architecture")).href);
  const configApi = consumerRequire("@monoatlas/analyzer/config");
  assert.equal(consumerRequire("vite/package.json").version, architectureApi.seedRuntimeCatalog["react-vite"].devDependencies.vite);
  const authoredSeedConfig = loadSeedConfiguration(configApi, consumer).authored;
  assert.equal(authoredSeedConfig.applications.client.architecture.version, 2);
  assert.ok(Object.hasOwn(authoredSeedConfig.applications.client.architecture.features, "orders"));
  assert.equal(Object.hasOwn(authoredSeedConfig.applications.client, "units"), false,
    "canonical client application config must omit the private top-level unit projection");
  const projectedSeedConfig = architectureApi.readRepositoryConfiguration(authoredSeedConfig);
  assert.ok(Object.hasOwn(projectedSeedConfig.applications.client.architecture.features, "orders"));
  const typeRecords = publicAnalysis.execution.records.filter((record) =>
    ["TYPE-001", "TYPE-003", "TYPE-004"].includes(record.ruleId) && record.owner?.applicationId === "client");
  assert.equal(typeRecords.length, 3, "the public analysis must report all client type-locality requirements");
  assert.ok(typeRecords.every((record) => record.status === "completed" && record.scope.coverage === "observed"));
  assert.ok(typeRecords.every((record) => record.scope.paths.some((file) => file.startsWith("client/src/"))));

  const typeProbeRoot = path.join(scratch, "package-type-locality");
  fs.mkdirSync(typeProbeRoot);
  for (const relative of ["package.json", ".monoatlas/config.yaml", ".monoatlas/config", "client"]) {
    fs.cpSync(path.join(consumer, relative), path.join(typeProbeRoot, relative), { recursive: true });
  }
  fs.symlinkSync(path.join(consumer, "node_modules"), path.join(typeProbeRoot, "node_modules"), "junction");
  const typeConfiguration = loadSeedConfiguration(configApi, typeProbeRoot);
  const typeConfig = structuredClone(typeConfiguration.authored);
  const packageId = "public-contract";
  const packageRoot = `packages/${packageId}`;
  const packageName = "@acceptance/public-contract";
  const renderedPackage = architectureApi.renderPackageBlueprint({
    name: packageName, blueprint: "pure", distribution: "source", examples: false,
  });
  typeConfig.workspaces[packageId] = { root: packageRoot, manifest: `${packageRoot}/package.json` };
  typeConfig.packages[packageId] = {
    workspaceId: packageId,
    name: packageName,
    capabilities: [...renderedPackage.capabilities],
    architecture: {
      extensions: {
        "package-policy": renderedPackage.policy.enabled,
        "source-lint": renderedPackage.policy.sourceLint ?? renderedPackage.policy.enabled,
        "public-imports": renderedPackage.policy.enforcePublicImports,
      },
      decisions: {
        facade: null, portable: null,
        layout: renderedPackage.policy.layout,
        layers: renderedPackage.policy.layers,
        "source-entrypoints": renderedPackage.policy.sourceEntrypoints,
        "allowed-dependencies": renderedPackage.policy.allowedDependencies,
        contract: renderedPackage.contract,
      },
    },
  };
  typeConfig.testingSystem.owners.push({
    owner: `package:${packageId}`,
    sourceRoots: ["src"],
    testRoot: "tests",
    management: "unmanaged",
    reason: "Type-locality acceptance probe only; this package fixture does not define an executable package test suite.",
  });
  typeConfig.tooling.paths.packages = "packages";
  typeConfig.tooling.typescript.projects = [...new Set([
    ...typeConfig.tooling.typescript.projects, `${packageRoot}/tsconfig.json`,
  ])];
  typeConfig.tooling.tools.typecheck.projects = [...new Set([
    ...(typeConfig.tooling.tools.typecheck.projects ?? []), `${packageRoot}/tsconfig.json`,
  ])];
  writeSeedConfiguration(typeProbeRoot, typeConfiguration, typeConfig);
  const packageConfigurationDirectory = path.join(typeProbeRoot, ".monoatlas/config/packages");
  fs.mkdirSync(packageConfigurationDirectory, { recursive: true });
  fs.writeFileSync(path.join(packageConfigurationDirectory, `${packageId}.yaml`),
    `${JSON.stringify(typeConfig.packages[packageId], null, 2)}\n`);
  const packageIndexPath = path.join(typeProbeRoot, ".monoatlas/config/packages.yaml");
  const packageIndex = fs.readFileSync(packageIndexPath, "utf8").trim();
  const packageInclude = `${packageId}: !include config/packages/${packageId}.yaml`;
  if (!packageIndex.split("\n").includes(packageInclude)) {
    fs.writeFileSync(packageIndexPath, `${packageIndex === "{}" ? "" : `${packageIndex}\n`}${packageInclude}\n`);
  }
  const workspaceManifestPath = path.join(typeProbeRoot, "package.json");
  const workspaceManifest = JSON.parse(fs.readFileSync(workspaceManifestPath, "utf8"));
  const workspacePatterns = Array.isArray(workspaceManifest.workspaces)
    ? workspaceManifest.workspaces : workspaceManifest.workspaces?.packages ?? [];
  workspaceManifest.workspaces = [...new Set([...workspacePatterns, "packages/*"])];
  fs.writeFileSync(workspaceManifestPath, `${JSON.stringify(workspaceManifest, null, 2)}\n`);
  fs.mkdirSync(path.join(typeProbeRoot, packageRoot, "src"), { recursive: true });
  for (const file of renderedPackage.files.filter(({ path: filename }) => ["package.json", "tsconfig.json"].includes(filename))) {
    const filename = path.join(typeProbeRoot, packageRoot, file.path);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, file.contents);
  }
  fs.writeFileSync(path.join(typeProbeRoot, packageRoot, "src/index.ts"), [
    "export interface PublicPackageRequest { id: string; }",
    'export type { PublicTypesRequest } from "./public.types.js";',
    "",
  ].join("\n"));
  fs.writeFileSync(path.join(typeProbeRoot, packageRoot, "src/public.types.ts"),
    "export interface PublicTypesRequest { value: string; }\n");
  fs.writeFileSync(path.join(typeProbeRoot, packageRoot, "src/internal-types.ts"),
    "export interface UnusedInternalPackageType { marker: string; }\n");
  fs.writeFileSync(path.join(typeProbeRoot, packageRoot, "src/private-value.types.ts"),
    "export interface SingleConsumerValue { amount: number; }\n");
  fs.writeFileSync(path.join(typeProbeRoot, packageRoot, "src/read-total.ts"),
    'import type { SingleConsumerValue } from "./private-value.types.js";\nexport function readTotal(value: SingleConsumerValue) { return value.amount; }\n');
  const previousConsumer = consumer;
  consumer = typeProbeRoot;
  const packageTypeCheck = () => analyze(["check", "--owner", packageId, "--checks-only"], [0, 1]);
  const packageTypeAnalysis = packageTypeCheck();
  const packageTypeDiagnostics = packageTypeAnalysis.diagnostics.filter(({ location }) =>
    location?.file?.startsWith(`${packageRoot}/`));
  assert.equal(packageTypeDiagnostics.some(({ ruleId, location }) =>
    ["TYPE-003", "TYPE-004"].includes(ruleId) && location.file === `${packageRoot}/src/public.types.ts`), false,
  `a dedicated type re-exported from the declared entry must not be classified as private or single-use: ${JSON.stringify(packageTypeDiagnostics)}`);
  assert.deepEqual(packageTypeAnalysis.unknown ?? [], [],
    "the explicitly declared source contract must resolve without fabricated capability metadata");
  const requirements = [
    { id: "TYPE-001", file: "index.ts", name: "PublicPackageRequest" },
    { id: "TYPE-003", file: "internal-types.ts", name: "UnusedInternalPackageType" },
    { id: "TYPE-004", file: "private-value.types.ts", name: "SingleConsumerValue" },
  ];
  const packageRecord = (analysis, id) => analysis.execution.records.find((record) =>
    record.owner?.packageId === packageId && record.ruleId === id && record.executor.rule === "type-locality");
  const packageFindings = (analysis, { id, file, name }) => analysis.diagnostics.filter(({ ruleId, location, message }) =>
    ruleId === id && location.file === `${packageRoot}/src/${file}` && message.includes(name));
  const baselineRules = structuredClone(typeConfig.tooling.rules);
  for (const [index, requirement] of requirements.entries()) {
    const { id, file } = requirement;
    const inspection = command(["inspect-rule", id]);
    assert.equal(inspection.rule.id, id);
    assert.equal(inspection.configuration.defaults.enabled, true);
    assert.ok(inspection.rule.executors.some(({ rule }) => rule === "type-locality"), id);
    const record = packageRecord(packageTypeAnalysis, id);
    assert.equal(record?.status, "completed", id);
    assert.equal(record.scope.coverage, "observed", id);
    assert.ok(record.scope.paths.includes(`${packageRoot}/src/${file}`), id);
    assert.equal(packageFindings(packageTypeAnalysis, requirement).length, 1, `${id} must apply by default`);

    // Rotate all three controls to verify each requirement independently.
    const excepted = requirements[(index + 1) % requirements.length];
    const active = requirements[(index + 2) % requirements.length];
    typeConfig.tooling.rules = {
      ...baselineRules,
      [id]: { enabled: false, severity: null, options: {}, exceptions: [] },
      [excepted.id]: { enabled: true, severity: null, options: {}, exceptions: [`${packageRoot}/src/${excepted.file}`] },
      [active.id]: { enabled: true, severity: "warning", options: {}, exceptions: [] },
    };
    writeSeedConfiguration(typeProbeRoot, typeConfiguration, typeConfig);
    const controlled = packageTypeCheck();
    assert.equal(packageRecord(controlled, id)?.status, "disabled", id);
    assert.deepEqual(packageFindings(controlled, requirement), [], id);
    assert.deepEqual(packageFindings(controlled, excepted), [], excepted.id);
    assert.deepEqual(packageFindings(controlled, active).map(({ severity }) => severity), ["warning"], active.id);
  }
  consumer = previousConsumer;
  console.log("PASS installed package type locality preserves public contracts and independently controls TYPE-001, TYPE-003 and TYPE-004");

  const extensionDirectory = path.join(consumer, ".monoatlas");
  const extensionPath = path.join(extensionDirectory, "index.js");
  const hadExtension = fs.existsSync(extensionPath);
  const originalExtension = hadExtension ? fs.readFileSync(extensionPath) : null;
  const originalExtensionStat = hadExtension ? fs.statSync(extensionPath) : null;
  try {
    write(".monoatlas/index.js", `import { defineMessage, defineRepoExtension } from "@monoatlas/analyzer/extension";

const probe = defineMessage({
  code: "CUSTOM-ACCEPTANCE-001",
  family: "QUALITY",
  subject: "source-code",
  summary: "The packed extension worker must run the installed check.",
  reason: "The installed consumer must discover its repository requirement.",
  fix: "Refresh the generated contract from its source.",
  configuration: {
    architecture: { status: "unmapped", effects: [], reason: "This installed check has no declared architecture effects." },
    inputs: [{ path: "generated contract and owning source", role: "checker-facts", description: "The installed repository check evaluates the generated contract against its owner." }],
  },
  defaultSeverity: "warning",
  executors: [{ provider: "workspace", integration: "repository-check", rule: "packed-extension-probe" }],
});

export default defineRepoExtension({
  name: "packed-worker-acceptance",
  registry: { custom: { packedExtensionProbe: probe } },
  checks: [{ name: "packed-extension-probe", ruleId: "CUSTOM-ACCEPTANCE-001",
    run: () => ({ ok: false, output: "installed extension executed" }) }],
});
`);
    const extensionResult = JSON.parse(run(process.execPath,
      [extensionWorker, "packed-extension-probe", "--format=json"], consumer));
    assert.deepEqual(extensionResult.errors, []);
    assert.deepEqual(extensionResult.diagnostics, [{
      code: "CUSTOM-ACCEPTANCE-001",
      message: 'Extension check "packed-extension-probe" failed: installed extension executed',
    }]);
    write(".monoatlas/index.js", `import { defineMessage, defineRepoExtension } from "@monoatlas/analyzer/extension";
export default defineRepoExtension({
  registry: { custom: { mismatch: defineMessage({
    code: "CUSTOM-ACCEPTANCE-002", summary: "Generated contracts match their source.",
    reason: "The fixture requirement checks that generated contracts stay synchronized with their source.",
    fix: "Regenerate the contract from its owning source.",
    configuration: {
      architecture: { status: "unmapped", effects: [], reason: "Generated contract freshness has no declared architecture effects." },
      inputs: [{ path: "generated contract and owning source", role: "checker-facts", description: "The repository check evaluates the generated contract against its owner." }],
    },
    executors: [{ provider: "workspace", integration: "repository-check", rule: "different-check" }],
  }) } },
  checks: [{ name: "packed-extension-probe", ruleId: "CUSTOM-ACCEPTANCE-002", run: () => true }],
});
`);
    const mismatch = command(["check"], 1);
    assert.ok(mismatch.errors.some(({ message }) => /CUSTOM-ACCEPTANCE-002.*packed-extension-probe/.test(message)));

    fs.copyFileSync(new URL("./fixtures/no-legacy-call.mjs", import.meta.url), extensionPath);

    const configApi = await import(pathToFileURL(consumerRequire.resolve("@monoatlas/analyzer/config")).href);
    const eslintApi = await import(pathToFileURL(consumerRequire.resolve("@monoatlas/analyzer/eslint")).href);
    const registryApi = await import(pathToFileURL(consumerRequire.resolve("@monoatlas/analyzer/registry")).href);
    const customExtension = (await import(`${pathToFileURL(extensionPath).href}?acceptance=${Date.now()}`)).default;
    const mergedRegistry = registryApi.mergeRuleRegistries(registryApi.lintMessageRegistry, customExtension.registry);
    const inspection = registryApi.inspectRule(mergedRegistry, "CUSTOM-001");
    assert.equal(inspection.rule.summary, "Direct calls to the legacyCall identifier are forbidden.");
    assert.equal(inspection.rule.subject, "api-call");
    assert.equal(typeof inspection.rule.message, "string");
    assert.deepEqual(inspection.rule.details, []);
    const xstateInspection = registryApi.inspectRule(registryApi.lintMessageRegistry, "XSTATE-001");
    assert.ok(xstateInspection.rule.details.length > 0);
    assert.ok(xstateInspection.rule.message.includes(xstateInspection.rule.details[0]));
    const repositoryConfig = await configApi.loadConfig(consumer);
    const { ESLint } = eslintApi;
    const controlsFor = (control = {}) => ({
      ...repositoryConfig.tooling.rules,
      "CUSTOM-001": { enabled: true, severity: "error", options: {}, exceptions: [], ...control },
    });
    const customRuleFile = "client/src/features/orders/domain/custom-rule-sample.js";
    const withRuleControls = (rules) => {
      const candidate = { ...repositoryConfig, tooling: { ...repositoryConfig.tooling, rules } };
      // Changed declarations must be resolved again rather than reusing the
      // model fingerprint returned for the original loaded configuration.
      delete candidate.model;
      return candidate;
    };
    const lintCustomRule = async (source, rules = {}) => {
      write(customRuleFile, source);
      const eslint = new ESLint({
        cwd: consumer,
        overrideConfigFile: true,
        overrideConfig: eslintApi.createConfig({
          config: withRuleControls(controlsFor(rules["CUSTOM-001"] ?? {})),
          extension: customExtension,
        }),
      });
      const [result] = await eslint.lintText(source, { filePath: path.join(consumer, customRuleFile) });
      return result.messages;
    };
    const directCall = await lintCustomRule("function legacyCall() {}\nlegacyCall();\n");
    assert.deepEqual(directCall.map(({ ruleId }) => ruleId), ["monoatlas-custom/no-legacy-call"]);
    assert.match(directCall[0].message, /CUSTOM-001/);
    assert.deepEqual(await lintCustomRule("function currentCall() {}\ncurrentCall();\n"), []);
    assert.deepEqual(await lintCustomRule("function legacyCall() {}\nconst call = legacyCall;\nvoid call;\nconst object = { legacyCall() {} };\nobject.legacyCall();\n"), []);

    const disabled = await lintCustomRule("function legacyCall() {}\nlegacyCall();\n", { "CUSTOM-001": { enabled: false } });
    assert.deepEqual(disabled, []);
    const warning = await lintCustomRule("function legacyCall() {}\nlegacyCall();\n", {
      "CUSTOM-001": { severity: "warning" },
    });
    assert.equal(warning.length, 1);
    assert.equal(warning[0].severity, 1);
    const excepted = await lintCustomRule("function legacyCall() {}\nlegacyCall();\n", {
      "CUSTOM-001": { exceptions: [customRuleFile] },
    });
    assert.deepEqual(excepted, []);
    fs.rmSync(path.join(consumer, customRuleFile), { force: true });
    assert.throws(() => eslintApi.createConfig({
      config: withRuleControls({ ...repositoryConfig.tooling.rules, "ARCH-028": { enabled: false, severity: "error", options: {}, exceptions: [] } }),
      extension: customExtension,
    }), /Retired MonoAtlas rule ID/);
    assert.throws(() => eslintApi.createConfig({
      config: withRuleControls({ ...repositoryConfig.tooling.rules, "CUSTOM-999": { enabled: false, severity: "error", options: {}, exceptions: [] } }),
      extension: customExtension,
    }), /Unknown or retired MonoAtlas rule ID/);
    console.log("PASS installed analyzer executes and inspects a custom ESLint rule");
  } finally {
    if (hadExtension) {
      fs.writeFileSync(extensionPath, originalExtension);
      fs.utimesSync(extensionPath, originalExtensionStat.atime, originalExtensionStat.mtime);
    }
    else fs.rmSync(extensionPath, { force: true });
  }
  console.log("PASS installed analyzer type-locality checks and extension worker execute in the consumer");

  run(npm, ["run", "build"]);
  run(npm, ["test", "--workspace", "@monoatlas/client", "--", "--maxWorkers=1"]);
  run(npm, ["run", "test:e2e", "--workspace", "@monoatlas/client", "--", "--workers=1"]);
  console.log("PASS installed tarballs: complete check, production build and Chromium UI interaction");

  const domain = "client/src/features/orders/domain/forbidden-react.ts";
  write(domain, 'import { useState } from "react";\nvoid useState;\n');
  let result = analyze(["lint", "--eslint-only"], 1);
  assertSeedProviderOutcome(result, { root: consumer, projections: [], additionalDiagnosticKeys: [`${domain}:BOUNDARY-011`] });
  assert.deepEqual(result.diagnostics.map(({ ruleId, location }) => [ruleId, location.file]), [["BOUNDARY-011", domain]]);
  fs.rmSync(path.join(consumer, domain));
  const component = "client/src/features/orders/ui/components/greeting-form.tsx";
  const original = fs.readFileSync(path.join(consumer, component), "utf8");
  write(component, original.replace('const [name, setName] = useState("");',
    'if (inputId) { useState(""); }\n  const [name, setName] = useState("");'));
  result = analyze(["lint", "--eslint-only"], 1);
  assertSeedProviderOutcome(result, { root: consumer, projections: [], additionalDiagnosticKeys: [`${component}:REACT-017`] });
  assert.deepEqual(result.diagnostics.map(({ ruleId, location }) => [ruleId, location.file]),
    [["REACT-017", component]]);
  write(component, original);
  const unsafeRender = "client/src/features/orders/ui/components/unsafe-render.tsx";
  write(unsafeRender, `import type { ReactElement } from "react";

export function UnsafeRender(): ReactElement {
  return <span>{Math.random()}</span>;
}
`);
  result = analyze(["lint", "--eslint-only"], 1);
  assertSeedProviderOutcome(result, { root: consumer, projections: [], additionalDiagnosticKeys: [`${unsafeRender}:REACT-012`] });
  assert.deepEqual(result.diagnostics.map(({ ruleId, location }) => [ruleId, location.file]),
    [["REACT-012", unsafeRender]]);
  assert.equal(result.diagnostics[0].certainty, "static-approximation");
  fs.rmSync(path.join(consumer, unsafeRender));
  clean([seed.projection]);
  console.log("PASS framework boundary, React hook and compiler-analysis violations are detected, corrected code is clean");

  write("change.request.json", JSON.stringify({ kind: "add-feature", feature: "support",
    scope: { kind: "application", applicationId: "client" } }));
  const plan = command(["plan", "change.request.json", "--save", "change.plan.json"]);
  assert.equal(plan.status, "reviewable");
  assert.equal(command(["validate-plan", "change.plan.json"]).valid, true);
  assert.equal(command(["apply", "change.plan.json", "--dry-run"]).ok, true);
  const support = "client/src/features/support";
  assert.equal(fs.existsSync(path.join(consumer, support)), false);
  assert.equal(command(["apply", "change.plan.json"]).ok, true);
  assert.equal(fs.readFileSync(path.join(consumer, component), "utf8"), original);
  clean([seed.projection], plan.operations.filter(({ path: file }) => file.startsWith(`${support}/`)));
  const supportEntry = `${support}/index.ts`;
  const supportInventory = command(["tests", "inspect", "--file", supportEntry]);
  assert.equal(supportInventory.files.find(({ path: file }) => file === supportEntry)?.role, "production");
  run(npm, ["run", "build"]);
  run(npm, ["test", "--workspace", "@monoatlas/client", "--", "--maxWorkers=1"]);
  run(npm, ["run", "test:e2e", "--workspace", "@monoatlas/client", "--", "--workers=1"]);
  console.log("PASS structural change through installed CLI preserves the working React app");

  const installedModules = path.join(consumer, "node_modules");
  const { createSeedDesign } = architectureApi;
  consumer = path.join(scratch, "custom-paths");
  fs.mkdirSync(consumer);
  run("git", ["init", "--quiet"]);
  const design = createSeedDesign({ runtime: "react-vite", featureNames: ["orders", "billing"],
    applications: { client: { kind: "react-client", root: "web/client" } },
    architecture: { layers: { domain: "business", application: "logic", ui: "ui" },
      decisions: { "use-case-organization": "read-write" } },
    selection: { starters: true, examples: [{ id: "inventory-reservation", owner: "orders" }] },
  });
  write("design.json", JSON.stringify(design));
  const customPreview = command(["seed", "--design", "design.json", "--dry-run"]);
  assert.equal(fs.existsSync(path.join(consumer, "client")), false);
  const customSeed = command(["seed", "--design", "design.json"]);
  assert.deepEqual(customSeed.projection, customPreview.projection);
  await assignIsolatedPlaywrightPort(path.join(consumer, design.applications.client.root));
  // This variation reuses the independently installed stack, with another source tree.
  fs.symlinkSync(installedModules, path.join(consumer, "node_modules"), "junction");
  assert.match(fs.readFileSync(path.join(consumer, "web/client/src/features/orders/index.ts"), "utf8"), /reserveStock/);
  clean([customSeed.projection]);
  run(npm, ["run", "build"]);
  run(npm, ["test", "--workspace", "@monoatlas/client", "--", "--maxWorkers=1"]);
  run(npm, ["run", "test:e2e", "--workspace", "@monoatlas/client", "--", "--workers=1"]);
  console.log("PASS packaged seed with multiple features, custom paths/layers and a selected domain example");
  passed = true;
  console.log("React consumer acceptance passed.");
} finally {
  if (process.env.MONOATLAS_ACCEPTANCE_KEEP === "1" || !passed) {
    console.log(`Consumer and evidence retained at ${scratch}`);
  } else fs.rmSync(scratch, { recursive: true, force: true });
}
