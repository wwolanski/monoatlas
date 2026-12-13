import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** Installed-consumer proofs for testing-system discovery and provider inspection backlog fixes. */
export async function verifyTestingBacklog({ consumer, cli, arch, testing, run, write, writeJson, require, scratch }) {
  const records = [];
  const gate = (id, detail = {}) => records.push({ id, status: "passed", ...detail });
  const command = async (executable, args, statuses = [0], cwd) => {
    const result = await run(process.execPath, [executable, ...args, "--format", "json", "--full"], cwd, statuses);
    let value;
    try { value = JSON.parse(result.stdout); } catch { /* Expected CLI errors can be plain text. */ }
    return { ...result, value };
  };
  const outputJson = (result, label) => {
    if (result?.value && typeof result.value === "object") return result.value;
    const text = result?.stdout ?? "";
    try { return JSON.parse(text); } catch (error) { throw new Error(`${label} did not return JSON: ${error.message}\n${text}`); }
  };
  const readFile = (root, relative) => fs.readFileSync(path.join(root, relative), "utf8");
  const writeText = (root, relative, text) => write(root, relative, text);
  const findingsFor = (report, id, filename = null) => {
    const candidates = [
      ...(report.static?.findings ?? []),
      ...(report.static?.diagnostics ?? []),
      ...(report.diagnostics ?? []),
    ];
    const seen = new Set();
    return candidates.map((entry) => ({
      ...entry,
      file: entry.file ?? entry.location?.file ?? null,
      status: entry.status ?? (entry.severity === "error" ? "violation" : undefined),
    })).filter((entry) => {
      if (entry.ruleId !== id || (filename !== null && entry.file !== filename)) return false;
      const key = JSON.stringify([entry.ruleId, entry.file, entry.message, entry.status]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };
  const inspect = async (root, config) => {
    const report = await testing.inspectTestingSystem({ root, config });
    assert.notEqual(report.status, "configuration-error", JSON.stringify(report.errors ?? report));
    assert.equal(report.static?.execution?.status, "not-run", "inspection must not execute test suites");
    return report;
  };
  const consumerRoot = path.join(scratch, "testing-backlog-consumer");
  fs.mkdirSync(consumerRoot, { recursive: true });
  writeJson(consumerRoot, "package.json", { name: "testing-backlog-consumer", private: true, type: "module" });
  const modulesLink = path.join(consumerRoot, "node_modules");
  if (!fs.existsSync(modulesLink)) fs.symlinkSync(path.join(consumer, "node_modules"), modulesLink, "dir");
  await run("git", ["init", "--quiet"], consumerRoot, [0]);

  const testsHelp = await run(process.execPath, [cli, "tests", "--help"], consumerRoot, [0]);
  const operationHelp = {
    discover: ["--suite ID", "--variant ID", "tests discover --suite"],
    run: ["--gate ID", "--force", "--format text|json", "tests run --gate"],
    verify: ["--evidence FILE", "tests verify --gate"],
    example: ["--profile NAME", "monoatlas.test-bridge/v1"],
  };
  for (const [operation, details] of Object.entries(operationHelp)) {
    assert.ok(testsHelp.stdout.includes(`matlas help tests ${operation}`));
    const detail = await run(process.execPath, [cli, "help", "tests", operation], consumerRoot, [0]);
    for (const entry of details) {
      assert.ok(detail.stdout.includes(entry), `installed tests ${operation} help must document ${entry}`);
    }
  }

  // Ask the installed CLI for the exact public schema and complete authoring examples.
  const schema = outputJson(await command(cli, ["tests", "schema"], [0], consumerRoot), "tests schema");
  assert.equal(schema.apiVersion, "monoatlas.testing-schema/v1");
  assert.equal(schema.configField, "testingSystem");
  assert.deepEqual(schema.schema, arch.testingSystemConfigSchema, "CLI and installed architecture API must expose one schema object");
  const exampleOutput = outputJson(await command(cli, ["tests", "example"], [0], consumerRoot), "tests example");
  assert.equal(exampleOutput.apiVersion, "monoatlas.testing-example/v1");
  for (const profile of ["javascript-typescript", "technical-bridge"]) {
    const configuration = exampleOutput.profiles?.[profile]?.configuration;
    assert.ok(configuration?.testingSystem, `${profile} must contain a complete testingSystem declaration`);
    assert.ok(configuration?.tooling?.testing, `${profile} must retain the complete tooling.testing declaration`);
    writeJson(consumerRoot, ".monoatlas/config.yaml", configuration);
    const validation = await command(cli, ["config", "--proposal"], [0], consumerRoot);
    assert.ok(validation.stdout || validation.value, `${profile} should be consumable by matlas config`);
    assert.equal(JSON.parse(readFile(consumerRoot, ".monoatlas/config.yaml")).testingSystem.apiVersion, "monoatlas.testing-system/v1");
  }
  const exampleConfig = exampleOutput.profiles["javascript-typescript"].configuration;
  writeJson(consumerRoot, ".monoatlas/config.yaml", exampleConfig);
  const validReader = await command(cli, ["config", "--proposal"], [0], consumerRoot);
  assert.ok(validReader.stdout || validReader.value, "the complete example must pass the installed strict configuration reader");
  const missingExecutorDeclaration = structuredClone(exampleConfig);
  delete missingExecutorDeclaration.tooling.testing;
  writeJson(consumerRoot, ".monoatlas/config.yaml", missingExecutorDeclaration);
  const missingToolingResult = await command(cli, ["config", "--proposal"], [1], consumerRoot);
  assert.match(`${missingToolingResult.stdout ?? ""}${missingToolingResult.stderr ?? ""}${JSON.stringify(missingToolingResult.value ?? "")}`, /tooling\.testing|testing/i);
  const planHelp = await run(process.execPath, [cli, "plan", "--help"], consumerRoot, [0]);
  assert.match(planHelp.stdout, /configure-testing-system/);
  assert.ok(exampleOutput.scenarioTargets.some(({ target }) => target === "repository"));
  assert.match(exampleOutput.notes.join(" "), /#unit.*#responsibility/);
  writeJson(consumerRoot, ".monoatlas/config.yaml", exampleConfig);
  writeText(consumerRoot, "scripts/release.test.js", 'import test from "node:test";\ntest("release contract", () => {});\n');
  writeJson(consumerRoot, "configure-testing-system.request.json", {
    kind: "configure-testing-system", testingSystem: exampleConfig.testingSystem,
    classifications: [{ id: "release-unit", path: "scripts/release.test.js", level: "unit",
      targets: [{ owner: "repository" }], responsibility: "scripts" }],
  });
  const planResult = await command(cli, ["plan", "configure-testing-system.request.json"], [0], consumerRoot);
  const plan = planResult.value?.plan ?? planResult.value;
  assert.equal(plan.apiVersion, "monoatlas.change-plan/v3");
  assert.ok(Array.isArray(plan.tasks) && plan.tasks.length > 0, "configure-testing-system should return reviewable tasks");
  assert.ok(Array.isArray(plan.blockers), "configure-testing-system should report blockers explicitly");
  gate("testing schema and complete examples are available from installed CLI and pass strict reader", {
    profiles: ["javascript-typescript", "technical-bridge"], missingToolingTestingRejected: true,
    configureTestingSystemDiscoverable: true, configureTestingSystemProducesPlan: true, repositoryTargetHasNoQualifiers: true,
  });

  // Provider rules remain inspectable without becoming public MonoAtlas controls.
  const provider = outputJson(await command(cli, ["inspect-rule", "--provider-rule", "@typescript-eslint/unbound-method"], [0], consumerRoot), "provider rule inspection");
  assert.equal(provider.apiVersion, "monoatlas.provider-rule-inspection/v1");
  const providerRule = provider.rule ?? provider;
  assert.equal(providerRule.rule?.id ?? providerRule.id, "@typescript-eslint/unbound-method");
  assert.equal(provider.configuration?.controlsSupported, false);
  assert.match(provider.provider?.version ?? "", /^\d+\.\d+\.\d+/);
  const retired = await command(cli, ["inspect-rule", "ARCH-001"], [1], consumerRoot);
  assert.match(`${retired.stdout ?? ""}${retired.stderr ?? ""}${JSON.stringify(retired.value ?? "")}`, /retired|migrat/i);
  const unknownProvider = await command(cli, ["inspect-rule", "--provider-rule", "@typescript-eslint/not-a-real-rule"], [1], consumerRoot);
  assert.match(`${unknownProvider.stdout ?? ""}${unknownProvider.stderr ?? ""}${JSON.stringify(unknownProvider.value ?? "")}`, /unknown|not found|does not exist|provider/i);

  const qualityInspection = outputJson(await command(cli, ["inspect-rule", "QUALITY-002"], [0], consumerRoot), "QUALITY-002 inspection");
  const qualitySchema = qualityInspection.rule?.schema ?? qualityInspection.configuration?.schema;
  const objectBranch = qualitySchema?.oneOf?.find((entry) => entry.type === "object");
  assert.deepEqual(objectBranch?.required, ["enabled", "severity", "exceptions", "options"]);
  assert.ok(objectBranch.properties.severity.type.includes("null"), "null severity must remain an accepted explicit choice");
  for (const required of objectBranch.required) {
    const incomplete = structuredClone(exampleConfig);
    const control = { enabled: true, severity: "error", exceptions: [], options: {} };
    delete control[required];
    incomplete.tooling.rules["QUALITY-002"] = control;
    writeJson(consumerRoot, ".monoatlas/config.yaml", incomplete);
    const rejection = await command(cli, ["config", "--proposal"], [1], consumerRoot);
    assert.match(`${rejection.stdout ?? ""}${rejection.stderr ?? ""}${JSON.stringify(rejection.value ?? "")}`, /QUALITY-002|enabled|severity|exceptions|options/i,
      `reader should reject QUALITY-002 without ${required}`);
  }
  for (const control of [true, { enabled: true, severity: null, exceptions: [], options: {} }]) {
    const candidate = structuredClone(exampleConfig);
    candidate.tooling.rules["QUALITY-002"] = control;
    writeJson(consumerRoot, ".monoatlas/config.yaml", candidate);
    await command(cli, ["config", "--proposal"], [0], consumerRoot);
  }
  gate("provider inspection is versioned and outside public controls; public control schema is complete and reader-valid", {
    providerVersion: provider.provider.version, publicControlSupported: false, qualityObjectRequiredFields: objectBranch.required,
    booleanAndNullSeverityAccepted: true,
  });

  // Use an isolated repository owner with three explicit runner profiles; inspection is static/read-only.
  const root = path.join(scratch, "testing-backlog-static");
  fs.mkdirSync(root, { recursive: true });
  writeJson(root, "package.json", { name: "testing-backlog-static", private: true, type: "module", devDependencies: {
    vitest: "4.1.12", "@playwright/test": "1.64.1", eslint: "^9.0.0",
  } });
  const rootModulesLink = path.join(root, "node_modules");
  if (!fs.existsSync(rootModulesLink)) fs.symlinkSync(path.join(consumer, "node_modules"), rootModulesLink, "dir");
  const git = await run("git", ["init", "--quiet"], root, [0]);
  assert.equal(git.status, 0);
  const nodeVersion = process.version.replace(/^v/, "");
  const version = (runner) => arch.testingSystemCatalog.runnerVersions[runner][0];
  const suite = ({ id, runner, kind, include, environment = "node" }) => ({
    id, owner: "repository", kind, runner, runnerVersion: version(runner), cwd: ".", config: null,
    bridgeVersion: null, command: null, retryPolicy: { retries: 0 }, requiredCapabilities: ["discovery", "results"],
    files: { include, exclude: [] }, timeoutMs: 120000, environment, participants: [],
    variants: [{ id: "default", required: true, project: null, platform: "any", shards: [] }], prerequisites: [],
    coverage: { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] },
  });
  const config = arch.materializeRepositoryConfig();
  config.tooling.typescript.projects = [];
  config.tooling.typescript.lintProject = null;
  config.tooling.tools.typecheck.projects = [];
  config.tooling.ignores = ["**/.venv/**", "**/release-cache/**", "**/output/**"];
  config.tooling.testing.roots = [];
  config.testingSystem = {
    apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1",
    owners: [{ owner: "repository", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null }],
    suites: [
      suite({ id: "vitest-unit", runner: "vitest", kind: "unit", include: ["tests/src/vitest.unit.test.mjs", "tests/src/runtime-skip.unit.test.mjs", "tests/src/disabled.unit.test.mjs", "tests/src/malformed-declaration.unit.test.mjs"] }),
      { ...suite({ id: "node-unit", runner: "node-test", kind: "unit", include: ["tests/src/node*.unit.test.mjs"] }),
        files: { include: ["tests/src/node*.unit.test.mjs"], exclude: ["tests/src/node-conditional-skip.unit.test.mjs"] } },
      { ...suite({ id: "node-conditional-skip", runner: "node-test", kind: "unit", include: ["tests/src/node-conditional-skip.unit.test.mjs"] }),
        runnerVersion: nodeVersion },
      suite({ id: "native-run-smoke", runner: "node-test", kind: "unit", include: ["tests/backlog-unusual/runner-smoke.test.mjs"] }),
      suite({ id: "browser-e2e", runner: "playwright", kind: "e2e", include: ["tests/e2e/*.e2e.test.mjs"], environment: "browser" }),
    ],
    gates: [{ id: "node-skip-evidence", scopeOwners: ["repository"], requiredSuites: [{ suite: "node-conditional-skip", variants: ["default"] }],
      requiredCapabilities: ["discovery", "results"], policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } }],
    requirements: [], quarantine: [], deviations: [],
  };
  config.testingSystem.suites.find(({ id }) => id === "node-unit").runnerVersion = nodeVersion;
  const scenario = (id, targets = "repository") => `/*\n * @scenario-id ${id}\n * @targets ${targets}\n * @scenario The browser journey records its behavior.\n * @flow Open the route and inspect its visible result.\n * @expect The route displays the expected content.\n */\n`;
  const sources = {
    "src/vitest.js": "export const value = 1;\n",
    "src/node.js": "export const nodeValue = 1;\n",
    "src/browser.js": "export const browserValue = 1;\n",
    "tests/src/vitest.unit.test.mjs": 'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("wrong native runner import in Vitest suite", () => assert.equal(1, 1));\n',
    "tests/src/node.unit.test.mjs": 'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("uses the Node runner", () => assert.equal(1, 1));\n',
    "tests/src/runtime-skip.unit.test.mjs": 'import { describe, test, expect } from "vitest";\ndescribe("conditional runtime skip", () => { if (process.platform === "win32") test.skip("runtime case", () => {}); else test("active runtime case", () => expect(true).toBe(true)); });\n',
    "tests/src/disabled.unit.test.mjs": 'import { test, expect } from "vitest";\ntest.skip("declared disabled test", () => expect(true).toBe(true));\n',
    "tests/src/malformed-declaration.unit.test.mjs": 'import { test } from "vitest";\ntest("missing callback");\n',
    "tests/src/node-observed.unit.test.mjs": 'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("observes assertion rejection through rethrowing catch", async () => { await assert.rejects(Promise.reject(new Error("expected"))).catch((error) => { throw error; }); });\n',
    "tests/src/node-swallowed.unit.test.mjs": 'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("swallows assertion rejection", () => { assert.rejects(Promise.reject(new Error("expected"))).catch(() => {}); });\n',
    "tests/src/node-floating.unit.test.mjs": 'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("floats assertion rejection", () => { assert.rejects(Promise.reject(new Error("expected"))); });\n',
    "tests/src/node-stored.unit.test.mjs": 'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("awaits assertion after releasing the operation", async () => { const { promise, reject } = Promise.withResolvers(); const result = assert.rejects(promise); reject(new Error("expected")); await result; });\n',
    "tests/src/node-conditional.unit.test.mjs": 'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("can exit before checking the result", async () => { const result = assert.rejects(Promise.reject(new Error("expected"))); if (process.platform === "win32") return; await result; });\n',
    "tests/src/node-helper.unit.test.mjs": `import test from "node:test";
import assert from "node:assert/strict";
function checkValue() { assert.equal(1, 1); }
async function withValue(check) { await check(await Promise.resolve(1)); }
test("checks through a local helper", () => checkValue());
test("checks in an invoked callback", async () => { await withValue((value) => assert.equal(value, 1)); });
test("checks in an awaited subtest", async (t) => { await t.test("checks value", () => assert.equal(1, 1)); });\n`,
    "tests/src/node-unused-callback.unit.test.mjs": `import test from "node:test";
import assert from "node:assert/strict";
function ignore(callback) { return callback; }
test("registers a check without calling it", () => { ignore(() => assert.equal(1, 1)); });\n`,
    "tests/src/node-conditional-skip.unit.test.mjs": `import test from "node:test";
import assert from "node:assert/strict";
test("skips only on a nonempty platform name", { skip: process.platform.length > 0 }, () => assert.equal(1, 1));
test("does not skip", { skip: false }, () => assert.equal(1, 1));\n`,
    "tests/src/node-disabled.unit.test.mjs": `import test from "node:test";
import assert from "node:assert/strict";
test("always skips", { skip: true }, () => assert.equal(1, 1));
test("reports a skip with an empty reason", { skip: "" }, () => assert.equal(1, 1));
test("marks a todo", { todo: true }, () => assert.equal(1, 1));\n`,
    "tests/src/node-missing-callback.unit.test.mjs": 'import test from "node:test";\ntest("declares no callback", { skip: Boolean(process.env.MISSING_NODE_FIXTURE) });\n',
    "tests/backlog-unusual/runner-smoke.test.mjs": 'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("runs an untracked suite-selected test", () => assert.equal(2 + 2, 4));\n',
    "tests/e2e/awaited.e2e.test.mjs": `${scenario("browser-awaited")}import { test, expect } from "@playwright/test";\ntest("observes browser assertion", async ({ page }) => { await expect(page.locator("body")).toBeVisible().catch((error) => { throw error; }); });\n`,
    "tests/e2e/floating.e2e.test.mjs": `${scenario("browser-floating")}import { test, expect } from "@playwright/test";\ntest("does not observe browser assertion", async ({ page }) => { void expect(page.locator("body")).toBeVisible(); });\n`,
    "tests/e2e/runtime-skip.e2e.test.mjs": `${scenario("browser-runtime-skip")}import { test, expect } from "@playwright/test";\ntest("runtime conditional skip", async ({ page }) => { test.skip(process.env.MONOATLAS_SKIP_BROWSER === "1", "explicit runtime condition"); await expect(page.locator("body")).toBeVisible(); });\n`,
    "tests/e2e/duplicate.e2e.test.mjs": `${scenario("browser-runtime-skip")}import { test, expect } from "@playwright/test";\ntest("duplicate scenario identity", async ({ page }) => { await expect(page.locator("body")).toBeVisible(); });\n`,
    "tests/e2e/invalid-target.e2e.test.mjs": `${scenario("browser-invalid-target", "repository#responsibility:src")}import { test, expect } from "@playwright/test";\ntest("invalid repository target qualifier", async ({ page }) => { await expect(page.locator("body")).toBeVisible(); });\n`,
    "tests/.venv/lib/test_ignored.e2e.test.mjs": `${scenario("virtualenv-ignored")}import { test, expect } from "@playwright/test";\ntest("ignored virtualenv payload", async ({ page }) => { await expect(page.locator("body")).toBeVisible(); });\n`,
    "tests/release-cache/test_ignored.e2e.test.mjs": `${scenario("release-cache-ignored")}import { test, expect } from "@playwright/test";\ntest("ignored release cache payload", async ({ page }) => { await expect(page.locator("body")).toBeVisible(); });\n`,
    "tests/output/test_ignored.e2e.test.mjs": `${scenario("output-ignored")}import { test, expect } from "@playwright/test";\ntest("ignored output payload", async ({ page }) => { await expect(page.locator("body")).toBeVisible(); });\n`,
  };
  const ignoredOutsideTestRoot = ["release-cache", "output"].map((directory) => `${directory}/test_ignored.e2e.test.mjs`);
  for (const file of ignoredOutsideTestRoot) writeText(root, file, sources[`tests/${file}`]);
  for (const [relative, text] of Object.entries(sources)) writeText(root, relative, text);
  writeJson(root, ".monoatlas/config.yaml", config);
  const report = await inspect(root, config);
  const inventory = report.files ?? [];
  assert.ok(inventory.some(({ path: file }) => file === "tests/src/node.unit.test.mjs"), "Node test must be inventoried");
  assert.ok(inventory.some(({ path: file, runner }) => file === "tests/src/node.unit.test.mjs" && runner === "node-test"));
  assert.deepEqual(findingsFor(report, "VITEST-007", "tests/src/node.unit.test.mjs"), [], "native node:test imports in a Node suite must not trigger Vitest-007");
  assert.ok(findingsFor(report, "VITEST-007", "tests/src/vitest.unit.test.mjs").length, "node:test import in a Vitest suite must remain a violation");
  for (const ignored of ["tests/.venv/lib/test_ignored.e2e.test.mjs", ...ignoredOutsideTestRoot]) {
    assert.ok(!inventory.some(({ path: file }) => file === ignored), `${ignored} must be removed from active test inventory`);
  }
  // Managed test roots retain ordinary test candidates even when a provider ignore matches.
  // Suite assignment and static inventory are independent.
  for (const relative of ignoredOutsideTestRoot) {
    const file = `tests/${relative}`;
    const observed = inventory.find((entry) => entry.path === file);
    assert.equal(observed?.inventorySource, "declared-test-root", file);
    assert.equal(observed.ignoredByConfiguration, true, file);
    assert.equal(observed.candidate, true, file);
    assert.equal(observed.executable, true, file);
    assert.equal(observed.runner, "playwright", file);
    assert.deepEqual(observed.assignedSuites ?? [], [], file);
    assert.equal(observed.suiteSelectionReason, "no-declared-suite-selector-matches", file);
    assert.ok(findingsFor(report, "TEST-026", file).length, `${file} must report its missing suite assignment`);
  }
  const awaited = findingsFor(report, "TEST-035", "tests/e2e/awaited.e2e.test.mjs");
  assert.ok(!awaited.some(({ status }) => status === "violation"), "awaited/caught Playwright assertion must pass TEST-035");
  assert.ok(findingsFor(report, "TEST-035", "tests/e2e/floating.e2e.test.mjs").some(({ status }) => status === "violation"), "floating Playwright assertion must violate TEST-035");
  assert.ok(!findingsFor(report, "TEST-035", "tests/src/node-observed.unit.test.mjs").some(({ status }) => status === "violation"), "Node assertion caught and rethrown must pass TEST-035");
  assert.ok(findingsFor(report, "TEST-035", "tests/src/node-swallowed.unit.test.mjs").some(({ status }) => status === "violation"), "swallowed Node assertion rejection must violate TEST-035");
  assert.ok(findingsFor(report, "TEST-035", "tests/src/node-floating.unit.test.mjs").some(({ status }) => status === "violation"), "floating Node assertion rejection must violate TEST-035");
  const checked = outputJson(await command(cli, ["check", "--checks-only"], [1], root), "check --checks-only");
  assert.deepEqual(findingsFor(checked, "TEST-035", "tests/src/node-stored.unit.test.mjs"), [], "installed check must recognize an awaited stored Node assertion");
  assert.ok(findingsFor(checked, "TEST-035", "tests/src/node-conditional.unit.test.mjs").some(({ status }) => status === "violation"),
    "installed check must report a possible exit before the stored assertion was awaited");
  assert.ok(findingsFor(report, "TEST-024", "tests/e2e/duplicate.e2e.test.mjs").some(({ status }) => status === "violation"), "duplicate scenario IDs must be detected");
  assert.ok(findingsFor(report, "TEST-022", "tests/e2e/invalid-target.e2e.test.mjs").some(({ observed }) => observed === "violation"),
    "repository targets must reject responsibility qualifiers");
  const skipFindings = findingsFor(report, "VITEST-019", "tests/e2e/runtime-skip.e2e.test.mjs");
  assert.ok(!skipFindings.some(({ status }) => status === "violation"), "nested conditional runtime skip must not be treated as a disabled declaration");
  assert.deepEqual(findingsFor(report, "VITEST-018", "tests/e2e/runtime-skip.e2e.test.mjs"), [], "a direct runtime-conditional Playwright skip must not require a Vitest callback finding");
  assert.ok(findingsFor(report, "VITEST-018", "tests/src/malformed-declaration.unit.test.mjs").some(({ status }) => status === "violation"), "Vitest test declaration without callback must violate VITEST-018");
  assert.ok(findingsFor(report, "VITEST-019", "tests/src/disabled.unit.test.mjs").some(({ status }) => status === "violation"), "explicitly disabled test declaration must remain a violation");
  const controlledNative = (report, rule, file) => (report.static.diagnostics ?? [])
    .filter(({ ruleId, location }) => ruleId === rule && location?.file === file);
  const unusedCallbackFile = "tests/src/node-unused-callback.unit.test.mjs";
  const nodeDisabledFile = "tests/src/node-disabled.unit.test.mjs";
  const nodeSkipFile = "tests/src/node-conditional-skip.unit.test.mjs";
  const nodeMissingCallback = "tests/src/node-missing-callback.unit.test.mjs";
  assert.equal(controlledNative(report, "VITEST-001", "tests/src/node-helper.unit.test.mjs").length, 0);
  assert.equal(controlledNative(report, "VITEST-001", unusedCallbackFile).length, 1);
  assert.equal(controlledNative(report, "VITEST-019", nodeSkipFile).length, 0);
  assert.equal(controlledNative(report, "VITEST-019", nodeDisabledFile).length, 3);
  assert.equal(controlledNative(report, "VITEST-019", nodeMissingCallback).length, 0);
  assert.equal(controlledNative(report, "VITEST-018", nodeMissingCallback).length, 1);
  const controlled = structuredClone(config);
  controlled.tooling.rules["VITEST-001"] = { enabled: true, severity: "warn", options: {}, exceptions: [unusedCallbackFile] };
  controlled.tooling.rules["VITEST-019"] = { enabled: true, severity: "error", options: {}, exceptions: [nodeDisabledFile] };
  const exceptions = await inspect(root, controlled);
  assert.equal(controlledNative(exceptions, "VITEST-001", unusedCallbackFile).length, 0);
  assert.equal(controlledNative(exceptions, "VITEST-019", nodeDisabledFile).length, 0);
  controlled.tooling.rules["VITEST-001"].exceptions = [];
  controlled.tooling.rules["VITEST-019"].exceptions = [];
  const severities = await inspect(root, controlled);
  assert.equal(controlledNative(severities, "VITEST-001", unusedCallbackFile)[0]?.severity, "warning");
  assert.equal(controlledNative(severities, "VITEST-019", nodeDisabledFile)[0]?.severity, "error");
  controlled.tooling.rules["VITEST-001"].enabled = false;
  controlled.tooling.rules["VITEST-019"].enabled = false;
  const disabledControls = await inspect(root, controlled);
  assert.equal(controlledNative(disabledControls, "VITEST-001", unusedCallbackFile).length, 0);
  assert.equal(controlledNative(disabledControls, "VITEST-019", nodeDisabledFile).length, 0);
  const missingSkipVariant = await testing.verifyTestingEvidence({ root, config, gate: "node-skip-evidence" });
  assert.equal(missingSkipVariant.passed, false, "the required variant needs runtime evidence");
  const skipGate = await testing.runTestingSystem({ root, config, gate: "node-skip-evidence" });
  assert.equal(skipGate.passed, false, "a reported runtime skip is disallowed by the gate");
  assert.ok(skipGate.findings?.some(({ ruleId, status }) => ruleId === "TEST-031" && status === "violation"),
    `the runtime skip needs independent evidence: ${JSON.stringify(skipGate.findings)}`);
  gate("installed Node recognizer distinguishes called assertions, conditional declarations and runtime skips", {
    observedHelper: "passed", unusedCallback: "violation", conditionalSkip: "no-static-diagnostic",
    runtimeSkip: "TEST-031", requiredVariant: "verified", controls: ["enabled", "severity", "exceptions"],
  });
  const unusual = "tests/backlog-unusual/runner-smoke.test.mjs";
  assert.ok(inventory.some(({ path: file, candidate }) => file === unusual && candidate), "an atypically located untracked file selected by a suite remains a candidate");
  assert.equal(run("git", ["status", "--short", "--", unusual], root, [0]).stdout.trim().startsWith("??"), true, "the selected candidate must remain untracked");
  const discovery = await testing.discoverTestingSystem({ root, config, suite: "native-run-smoke", variant: "default" });
  assert.notEqual(discovery.status, "configuration-error", JSON.stringify(discovery.errors ?? discovery));
  assert.ok(discovery.runs?.some(({ fingerprint }) => fingerprint?.inputs?.some(({ path: input }) => input === unusual)),
  `public discovery must select ${unusual}: ${JSON.stringify(discovery.runs ?? discovery.suites)}`);
  const nativeRun = await testing.runTestingSystem({ root, config, suite: "native-run-smoke", variant: "default" });
  assert.ok(nativeRun.runs?.some(({ status, attempts }) => status === "passed" || attempts?.some(({ status: attempt }) => attempt === "passed")),
    `native Node runner should execute the isolated smoke test: ${JSON.stringify(nativeRun.runs)}`);
  gate("installed public inspection respects runner ownership, ignore paths, async browser assertions and declaration state", {
    runners: ["vitest", "node-test", "playwright"], ignoredPaths: ["tests/.venv", ...ignoredOutsideTestRoot],
    retainedUnassignedTests: ignoredOutsideTestRoot.map((file) => `tests/${file}`),
    awaitedPlaywright: "passed", floatingPlaywright: "violation", nestedRuntimeSkip: "active", disabledDeclaration: "violation",
    nodeCaughtAndRethrown: "passed", nodeSwallowed: "violation", nodeFloating: "violation",
    nodeStoredAssertion: "passed-in-installed-check", nodeConditionalObservation: "violation-in-installed-check",
    unusualUntracked: "discovered-and-run",
  });

  // A legacy package-wide Vitest selection must not override declared suite ownership.
  const legacyRoot = path.join(scratch, "testing-backlog-legacy-scope");
  fs.mkdirSync(legacyRoot, { recursive: true });
  writeJson(legacyRoot, "package.json", { name: "testing-backlog-legacy-scope", private: true, type: "module" });
  fs.symlinkSync(path.join(consumer, "node_modules"), path.join(legacyRoot, "node_modules"), "dir");
  writeText(legacyRoot, "packages/demo/src/value.js", "export const value = 1;\n");
  writeJson(legacyRoot, "packages/demo/package.json", { name: "@fixture/demo", private: true, type: "module" });
  writeText(legacyRoot, "packages/demo/tests/node.unit.test.mjs", 'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("declared native runner", () => assert.equal(1, 1));\n');
  writeText(legacyRoot, "packages/demo/tests/vitest.unit.test.mjs", 'import test from "node:test";\ntest("declared Vitest runner with wrong import", () => {});\n');
  const legacyScopeConfig = arch.materializeRepositoryConfig({
    workspaces: { demo: { root: "packages/demo", manifest: "packages/demo/package.json" } },
    packages: { demo: { workspaceId: "demo", name: "@fixture/demo", capabilities: ["node"],
      policy: { enabled: true, layout: arch.repositoryConfigurationCatalog.defaults.packagePolicy.defaultLayout,
        layers: structuredClone(arch.repositoryConfigurationCatalog.packageLayers), sourceEntrypoints: [],
        allowedDependencies: null, enforcePublicImports: true, typeLocality: arch.repositoryConfigurationCatalog.defaults.packagePolicy.typeLocality } } },
  });
  legacyScopeConfig.tooling.typescript.projects = [];
  legacyScopeConfig.tooling.typescript.lintProject = null;
  legacyScopeConfig.tooling.tools.typecheck.projects = [];
  legacyScopeConfig.tooling.paths.packages = "packages";
  legacyScopeConfig.tooling.testing.packages = [{ path: "packages/demo", source: "src", tests: "tests", environment: "node", coverage: "none" }];
  legacyScopeConfig.testingSystem = {
    apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1",
    owners: [{ owner: "package:demo", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null }],
    suites: [
      { ...suite({ id: "legacy-demo-node", runner: "node-test", kind: "unit", include: ["packages/demo/tests/node.unit.test.mjs"] }), owner: "package:demo", cwd: "packages/demo", runnerVersion: nodeVersion },
      { ...suite({ id: "legacy-demo-vitest", runner: "vitest", kind: "unit", include: ["packages/demo/tests/vitest.unit.test.mjs"] }), owner: "package:demo", cwd: "packages/demo" },
    ],
    gates: [], requirements: [], quarantine: [], deviations: [],
  };
  legacyScopeConfig.testingSystem.suites.find(({ id }) => id === "legacy-demo-node").runnerVersion = nodeVersion;
  writeJson(legacyRoot, ".monoatlas/config.yaml", legacyScopeConfig);
  const legacyScope = await inspect(legacyRoot, legacyScopeConfig);
  assert.ok(legacyScope.files.some(({ path: file, runner, owner }) => file === "packages/demo/tests/node.unit.test.mjs" && runner === "node-test" && owner === "package:demo"),
    "testingSystem suite selection owns the package-level Node test");
  assert.deepEqual(findingsFor(legacyScope, "VITEST-007", "packages/demo/tests/node.unit.test.mjs"), [],
    "broad legacy packages Vitest patterns must not create VITEST-007 for declared Node tests");
  assert.ok(findingsFor(legacyScope, "VITEST-007", "packages/demo/tests/vitest.unit.test.mjs").length,
    "the declared Vitest suite still rejects node:test imports");
  const publicConfigApi = await import(pathToFileURL(require.resolve("@monoatlas/analyzer/config")).href);
  const publicEslintApi = await import(pathToFileURL(require.resolve("@monoatlas/analyzer/eslint")).href);
  const packageEslintConfig = publicEslintApi.createConfig({
    config: publicConfigApi.resolveRepositoryConfig(legacyScopeConfig, legacyRoot), packageId: "demo", clientRuntime: false,
  });
  const packageLinter = new (require("eslint").ESLint)({ cwd: legacyRoot, overrideConfigFile: true,
    overrideConfig: packageEslintConfig, allowInlineConfig: false });
  const packageLint = async (filename) => (await packageLinter.lintFiles([path.join(legacyRoot, filename)]))[0].messages;
  const packageNodeMessages = await packageLint("packages/demo/tests/node.unit.test.mjs");
  const packageVitestMessages = await packageLint("packages/demo/tests/vitest.unit.test.mjs");
  assert.deepEqual(packageNodeMessages.filter(({ fatal }) => fatal), [], "public createConfig must parse the declared Node suite");
  assert.deepEqual(packageVitestMessages.filter(({ fatal }) => fatal), [], "public createConfig must parse the declared Vitest suite");
  const vitestNativeImportRule = ({ ruleId }) => ["VITEST-007", "vitest/no-import-node-test"].includes(ruleId);
  assert.ok(!packageNodeMessages.some(vitestNativeImportRule), "public createConfig must not assign the broad legacy Vitest plugin to the declared Node suite");
  assert.ok(packageVitestMessages.some(vitestNativeImportRule), "public createConfig must retain the native-import violation for the declared Vitest suite");
  gate("declared testingSystem runner ownership takes precedence over broad legacy package Vitest selection", {
    legacyPackagePattern: "packages/demo/tests/**", publicCreateConfig: true, nodeSuite: "node-test", vitestSuite: "vitest",
    nodeImport: "accepted", vitestImport: "VITEST-007",
  });

  // The installed ESLint API owns legacy Vitest scoping and option validation; no runner is launched.
  const eslintSpecifier = require.resolve("@monoatlas/analyzer/eslint");
  const eslintApi = await import(pathToFileURL(eslintSpecifier).href);
  const { ESLint } = require("eslint");
  const legacyConfig = arch.materializeRepositoryConfig();
  legacyConfig.tooling.typescript.projects = [];
  legacyConfig.tooling.typescript.lintProject = null;
  legacyConfig.tooling.tools.typecheck.projects = [];
  legacyConfig.tooling.paths.source = "src";
  legacyConfig.tooling.paths.features = "src/features";
  legacyConfig.tooling.paths.tests = "tests";
  legacyConfig.testingSystem = {
    apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1",
    owners: [{ owner: "repository", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null }],
    suites: [suite({ id: "eslint-vitest-unit", runner: "vitest", kind: "unit", include: ["tests/src/*.unit.test.js"] })],
    gates: [], requirements: [], quarantine: [], deviations: [],
  };
  const configApi = await import(pathToFileURL(require.resolve("@monoatlas/analyzer/config")).href);
  const resolvedLegacyConfig = configApi.resolveRepositoryConfig(legacyConfig, root);
  const flatConfig = eslintApi.createConfig({ config: resolvedLegacyConfig });
  const linter = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: flatConfig, allowInlineConfig: false });
  const lintText = async (text, filename) => (await linter.lintText(text, { filePath: path.join(root, filename) }))[0].messages;
  const publicVitestDiagnostic = ({ ruleId }) => ["VITEST-023", "vitest/valid-expect"].includes(ruleId);
  const supportedExpect = await lintText('import { it, expect } from "vitest"; it("two arguments", () => { expect(1, "meaning").toBe(1); });\n', "tests/src/valid-expect.unit.test.js");
  const invalidExpect = await lintText('import { it, expect } from "vitest"; it("three arguments", () => { expect(1, "one", "two").toBe(1); });\n', "tests/src/invalid-expect.unit.test.js");
  const missingExpect = await lintText('import { it, expect } from "vitest"; it("no asserted value", () => { expect().toBe(1); });\n', "tests/src/missing-expect.unit.test.js");
  assert.ok(!supportedExpect.some(publicVitestDiagnostic), "two-argument expect is supported");
  assert.ok(invalidExpect.some((entry) => publicVitestDiagnostic(entry) && /argument|parameter/i.test(entry.message)), "three-argument expect is rejected");
  assert.ok(missingExpect.some(publicVitestDiagnostic), "zero-argument expect is rejected");
  const awaitedPromise = await lintText('import { it, expect } from "vitest"; it("observed", async () => { const pending = expect(Promise.resolve(1)).resolves.toBe(1); await Promise.all([pending]); });\n', "tests/src/awaited-promise.unit.test.js");
  const floatingPromise = await lintText('import { it, expect } from "vitest"; it("floating", () => { const pending = expect(Promise.resolve(1)).resolves.toBe(1); });\n', "tests/src/floating-promise.unit.test.js");
  const asyncAssertionFinding = ({ ruleId }) => ["VITEST-016", "vitest/valid-expect-in-promise", "vitest/valid-expect"].includes(ruleId);
  assert.ok(!awaitedPromise.some(asyncAssertionFinding), "stored assertions observed by awaited Promise.all must pass");
  assert.ok(floatingPromise.some(asyncAssertionFinding), "unobserved stored assertion must be reported");
  gate("installed public ESLint config validates Vitest expect arity and observed async assertion flow", {
    expectTwoArguments: "accepted", expectThreeArguments: "rejected", awaitedPromiseAll: "accepted", floatingAssertion: "rejected",
  });

  const typedConfig = structuredClone(legacyConfig);
  typedConfig.tooling.typescript.projects = ["tsconfig.backlog.json"];
  typedConfig.tooling.typescript.lintProject = "tsconfig.backlog.json";
  typedConfig.tooling.typescript.manifest = ["src/**/*.ts", "tests/**/*.ts"];
  typedConfig.testingSystem.suites[0].files.include = ["tests/src/*.unit.test.{js,ts}"];
  writeJson(root, "tsconfig.backlog.json", { compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext",
    strict: true, noEmit: true }, include: ["src/**/*.ts", "tests/**/*.ts"] });
  const typedTest = "tests/src/typed.unit.test.ts";
  writeText(root, typedTest, `import { expect, test, vi } from "vitest";
class Service { value = 1; send(): number { return this.value; } }
const service = new Service();
declare const arbitrary: any;
vi.spyOn(service, "send");
test("checks references and matcher inputs", () => {
  expect(service.send).toHaveBeenCalled();
  expect(service?.send).toHaveBeenCalled();
  vi.mocked(service.send).mockReturnValue(1);
  expect({ label: "item" }).toMatchObject({ label: expect.stringMatching(/^item/) });
  const detached = service.send;
  const unsafe: string = arbitrary;
  const escaped: string = expect.stringMatching(/^item/);
  void detached; void unsafe; void escaped;
});\n`);
  const typedLinter = new ESLint({ cwd: root, overrideConfigFile: true, allowInlineConfig: false,
    overrideConfig: eslintApi.createConfig({ config: configApi.resolveRepositoryConfig(typedConfig, root), clientRuntime: false }) });
  const [typed] = await typedLinter.lintFiles([path.join(root, typedTest)]);
  assert.deepEqual(typed.messages.filter(({ fatal }) => fatal), [], "typed tests must load the actual installed TypeScript project");
  assert.equal(typed.messages.filter(({ ruleId }) => ruleId === "@typescript-eslint/unbound-method").length, 1,
    "only the genuinely detached method remains unbound; actual assertion and mock configuration references pass");
  assert.equal(typed.messages.filter(({ ruleId }) => ruleId === "@typescript-eslint/no-unsafe-assignment").length, 2,
    "the expected matcher is allowed while arbitrary any and escaping matcher values remain unsafe");
  gate("installed typed Vitest context accepts references and expected matchers without weakening genuine unsafe or detached operations", {
    unboundMethods: 1, unsafeAssignments: 2, installedTypedProject: "tsconfig.backlog.json",
  });

  const { analyzeRepository } = await import(pathToFileURL(require.resolve("@monoatlas/analyzer")).href);
  const configureNative = (value) => {
    value.tooling.typescript.projects = [];
    value.tooling.typescript.lintProject = null;
    for (const name of ["eslint", "typecheck", "knip"]) value.tooling.tools[name].enabled = false;
    value.tooling.tools.typecheck.projects = [];
    return value;
  };
  const nativeRoot = path.join(scratch, "testing-backlog-boundaries");
  fs.mkdirSync(nativeRoot, { recursive: true });
  await run("git", ["init", "--quiet"], nativeRoot, [0]);
  fs.symlinkSync(path.join(consumer, "node_modules"), path.join(nativeRoot, "node_modules"), "dir");
  writeJson(nativeRoot, "package.json", { name: "testing-backlog-boundaries", private: true, type: "module", workspaces: ["services/*"] });
  writeJson(nativeRoot, "services/api/package.json", { name: "@fixture/api", private: true, type: "module" });
  writeText(nativeRoot, "services/api/src/modules/orders/infrastructure/adapters/value.js", "export const value = 1;\n");
  writeText(nativeRoot, "services/api/src/modules/other/infrastructure/adapters/value.js", "export const other = 2;\n");
  const ownerTest = "services/api/tests/src/modules/orders/infrastructure/adapters/value.unit.test.mjs";
  const foreignTest = "services/api/tests/src/modules/orders/infrastructure/adapters/foreign.unit.test.mjs";
  const relativeImport = (from, to) => path.relative(path.dirname(from), to).split(path.sep).join("/");
  writeText(nativeRoot, ownerTest, `${scenario("typed-target-positive", "application:api#unit:orders#responsibility:src/modules/orders/infrastructure/adapters")}import test from 'node:test'; import assert from 'node:assert/strict';
import { value } from '${relativeImport(ownerTest, "services/api/src/modules/orders/infrastructure/adapters/value.js")}';
test('reads its own adapter', () => assert.equal(value, 1));\n`);
  writeText(nativeRoot, foreignTest, `import test from 'node:test'; import assert from 'node:assert/strict';
import { other } from '${relativeImport(foreignTest, "services/api/src/modules/other/infrastructure/adapters/value.js")}';
test('reaches another private module', () => assert.equal(other, 2));\n`);
  const nativeConfig = configureNative(arch.materializeRepositoryConfig({
    workspaces: { api: { root: "services/api", manifest: "services/api/package.json" }, host: { root: "tools/host", manifest: null } },
    applications: { api: { workspaceId: "api", profile: { id: "node-server", version: 1 }, units: ["orders", "other"],
      architecture: arch.createServerArchitecture({ units: ["orders", "other"] }), testing: null, scaffolding: null, rules: {} } },
    technical: { host: { workspaceId: "host", language: "javascript", reason: "Independent host toolchain with a helper manifest." } },
  }));
  nativeConfig.tooling.testing.roots = [];
  nativeConfig.tooling.ignores = ["tools/host/**"];
  nativeConfig.testingSystem = { apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1",
    owners: [
      { owner: "application:api", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null },
      { owner: "technical:host", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null },
    ], suites: [
      { ...suite({ id: "api-unit", runner: "node-test", kind: "unit", include: ["services/api/tests/**/*.unit.test.mjs"] }), owner: "application:api", runnerVersion: nodeVersion, cwd: "services/api" },
      { ...suite({ id: "host-unit", runner: "node-test", kind: "unit", include: ["tools/host/tests/**/*.unit.test.mjs"] }), owner: "technical:host", runnerVersion: nodeVersion, cwd: "tools/host" },
    ], gates: [], requirements: [], quarantine: [], deviations: [] };
  writeJson(nativeRoot, "tools/host/package.json", { name: "independent-host", private: true, packageManager: "pnpm@12.16.1" });
  writeText(nativeRoot, "tools/host/src/value.mjs", "export const value = 3;\n");
  writeText(nativeRoot, "tools/host/tests/src/value.unit.test.mjs", "import test from 'node:test'; import assert from 'node:assert/strict'; test('host', () => assert.equal(3, 3));\n");
  writeJson(nativeRoot, ".monoatlas/config.yaml", nativeConfig);
  const native = await analyzeRepository({ root: nativeRoot, command: "repo" });
  assert.deepEqual(native.errors.filter(({ stage }) => stage === "workspace-discovery"), [],
    "a technical root's exact helper manifest is not an npm-owned undeclared workspace");
  assert.deepEqual(native.diagnostics.filter(({ location, ruleId }) => location?.file === ownerTest &&
    ["TEST-001", "BOUNDARY-007", "BOUNDARY-008", "BOUNDARY-042"].includes(ruleId)), [], "full server mirror retains private access to its own module");
  assert.deepEqual(native.diagnostics.filter(({ location, ruleId }) => location?.file === ownerTest && ruleId === "TEST-022"), [],
    "the public inspector should accept a resolved owner, unit and responsibility target");
  assert.ok(native.diagnostics.some(({ location, ruleId }) => location?.file === foreignTest && ruleId === "TEST-001"),
    "a white-box mirror does not grant access to a foreign module's private implementation");
  const { formatDiagnostic } = await import(pathToFileURL(require.resolve("@monoatlas/analyzer/core")).href);
  const foreignDiagnostic = native.diagnostics.find(({ location, ruleId }) => location?.file === foreignTest && ruleId === "TEST-001");
  assert.equal(foreignDiagnostic.provider.id, "monoatlas");
  assert.equal(typeof foreignDiagnostic.capability, "string");
  assert.match(formatDiagnostic(foreignDiagnostic), /TEST-001/,
    "a test-convention finding from the installed public API must support the ordinary text formatter");
  const hostInspection = await inspect(nativeRoot, nativeConfig);
  assert.ok(hostInspection.files.some(({ path: file, executable }) => file === "tools/host/tests/src/value.unit.test.mjs" && executable),
    "generic provider ignores do not erase an explicit managed host suite");
  assert.deepEqual(findingsFor(hostInspection, "TEST-008", "tools/host/tests/src/value.unit.test.mjs"), [],
    "ignored host source responsibilities still exist for mirror evidence");

  const bridgePath = "tools/host/tests/integration/bridge/cross-runtime.integration.test.mjs";
  const bridgeTargets = [{ owner: "technical:host" }, { owner: "technical:plugin" }];
  const bridgeConfig = structuredClone(nativeConfig);
  bridgeConfig.workspaces.plugin = { root: "tools/host/plugin", manifest: null };
  bridgeConfig.technical.plugin = { workspaceId: "plugin", language: "csharp", reason: "Host plugin." };
  bridgeConfig.testingSystem.owners.push({ owner: "technical:plugin", sourceRoots: ["src"], testRoot: "tests",
    management: "no-executable", reason: "Covered by the host bridge suite." });
  const bridgeSuite = { ...suite({ id: "host-bridge", runner: "node-test", kind: "integration", include: [bridgePath] }),
    owner: "technical:host", cwd: "tools/host", runnerVersion: nodeVersion, crossOwnerPlacement: "suite-owner" };
  bridgeConfig.testingSystem.suites.push(bridgeSuite);
  const bridgeSource = `${scenario("cross-runtime-host-plugin", bridgeTargets.map(({ owner }) => owner).join(", "))}
    import test from "node:test"; import assert from "node:assert/strict";
    test("exchanges messages with the plugin", () => assert.deepEqual(JSON.parse('{"value":1}'), { value: 1 }));\n`;
  writeText(nativeRoot, bridgePath, bridgeSource);
  writeText(nativeRoot, "tools/host/plugin/src/Plugin.cs", "class Plugin {}\n");
  writeJson(nativeRoot, ".monoatlas/config.yaml", bridgeConfig);
  const hosted = outputJson(await command(cli, ["tests", "inspect"], [0, 1, 3], nativeRoot), "hosted scenario inspect");
  assert.ok(findingsFor(hosted, "TEST-011", bridgePath).some(({ status }) => status === "passed"));
  assert.equal(hosted.architecture.owners.find(({ owner }) => owner === "technical:host").suites.find(({ id }) => id === "host-bridge").crossOwnerPlacement,
    "suite-owner");
  writeJson(nativeRoot, "host-placement.request.json", { kind: "configure-testing-system", testingSystem: bridgeConfig.testingSystem,
    classifications: [{ id: "cross-runtime-host-plugin", path: bridgePath, level: "integration", targets: bridgeTargets }] });
  const hostedPlanResult = await command(cli, ["plan", "host-placement.request.json"], [0], nativeRoot);
  const hostedPlan = hostedPlanResult.value?.plan ?? hostedPlanResult.value;
  assert.deepEqual(hostedPlan.monorepoChange.moves, [], "a valid bridge subdirectory is preserved by the migration planner");
  assert.equal(hostedPlan.monorepoChange.classifications[0].expectedPath, "tools/host/tests/integration");
  delete bridgeSuite.crossOwnerPlacement;
  const ordinary = await inspect(nativeRoot, bridgeConfig);
  assert.ok(findingsFor(ordinary, "TEST-011", bridgePath).some(({ status, expected }) => status === "violation" && expected === "tests/integration"));
  bridgeConfig.tooling.rules["TEST-011"] = { enabled: true, severity: "warn", options: {}, exceptions: [bridgePath] };
  const excepted = await inspect(nativeRoot, bridgeConfig);
  assert.ok(findingsFor(excepted, "TEST-011", bridgePath).some(({ excepted, severity }) => excepted && severity === "warning"));
  assert.equal(excepted.static.diagnostics.some(({ ruleId, location }) => ruleId === "TEST-011" && location?.file === bridgePath), false);
  bridgeConfig.tooling.rules["TEST-011"] = false;
  const disabledPlacement = await inspect(nativeRoot, bridgeConfig);
  assert.ok(findingsFor(disabledPlacement, "TEST-011", bridgePath).some(({ enabled }) => enabled === false));
  gate("installed CLI and migration planner honor explicit cross-owner host placement and TEST-011 controls", {
    hostedPath: bridgePath, subjects: bridgeTargets, ordinaryPath: "tests/integration",
  });

  nativeConfig.tooling.ignores = [];
  writeJson(nativeRoot, "tools/host/nested/package.json", { name: "undeclared-nested", private: true });
  writeJson(nativeRoot, ".monoatlas/config.yaml", nativeConfig);
  const nested = await analyzeRepository({ root: nativeRoot, command: "repo" });
  assert.ok(nested.errors.some(({ code, field }) => code === "nested-manifest" && field === "tools/host/nested/package.json"),
    "an auxiliary root manifest does not legalize an arbitrary nested npm workspace");
  gate("installed server and technical ownership preserve full mirrors, ignored managed suites and manifest boundaries", {
    ownMirror: "accepted", foreignPrivateImport: "TEST-001", technicalHelperManifest: "accepted", nestedManifest: "rejected",
  });

  const projectRoot = path.join(scratch, "testing-backlog-projects");
  fs.mkdirSync(projectRoot, { recursive: true });
  await run("git", ["init", "--quiet"], projectRoot, [0]);
  fs.symlinkSync(path.join(consumer, "node_modules"), path.join(projectRoot, "node_modules"), "dir");
  writeJson(projectRoot, "package.json", { name: "testing-backlog-projects", private: true, type: "module", workspaces: ["apps/*"] });
  const projectConfig = configureNative(arch.materializeRepositoryConfig({
    workspaces: { good: { root: "apps/good", manifest: "apps/good/package.json" }, broken: { root: "apps/broken", manifest: "apps/broken/package.json" } },
    applications: Object.fromEntries(["good", "broken"].map((id) => [id, { workspaceId: id, profile: { id: "node-server", version: 1 },
      units: [], architecture: arch.createServerArchitecture({ units: [] }), testing: null, scaffolding: null, rules: {} }])),
  }));
  projectConfig.tooling.typescript.projects = ["apps/good/tsconfig.json", "apps/broken/tsconfig.json"];
  for (const id of ["good", "broken"]) {
    writeJson(projectRoot, `apps/${id}/package.json`, { name: id, private: true, type: "module" });
    writeJson(projectRoot, `apps/${id}/tsconfig.json`, { compilerOptions: { module: "NodeNext", moduleResolution: "NodeNext", baseUrl: ".",
      paths: { [`@${id}/*`]: ["src/*"] } }, include: ["src/**/*.ts"] });
    writeText(projectRoot, `apps/${id}/src/main.ts`, `import { value } from '@${id}/value.js'; import 'genuine-missing-dependency'; export { value };\n`);
    writeText(projectRoot, `apps/${id}/src/value.ts`, "export const value = 1;\n");
  }
  writeText(projectRoot, "apps/broken/tsconfig.json", "not-json\n");
  writeJson(projectRoot, ".monoatlas/config.yaml", projectConfig);
  const projectResult = await analyzeRepository({ root: projectRoot, command: "repo" });
  assert.equal(projectResult.graph.edges.find(({ path: file, specifier }) => file === "apps/good/src/main.ts" && specifier === "@good/value.js")?.status, "resolved",
    "the installed analyzer retains valid project aliases beside an invalid project configuration");
  assert.equal(projectResult.graph.edges.find(({ path: file, specifier }) => file === "apps/broken/src/main.ts" && specifier === "@broken/value.js")?.status, "unknown");
  assert.ok(projectResult.errors.some(({ project }) => project === "apps/broken/tsconfig.json"));
  assert.ok(projectResult.diagnostics.some(({ ruleId, location }) => ruleId === "DEPS-003" && location?.file === "apps/good/src/main.ts"),
    "a real dependency problem in the healthy owner remains a violation");
  assert.deepEqual(projectResult.diagnostics.filter(({ ruleId, location }) => ruleId === "DEPS-003" && location?.file === "apps/broken/src/main.ts"), [],
    "an invalid project configuration does not invent missing-dependency evidence");
  gate("installed analyzer isolates an invalid project configuration and retains valid project evidence", {
    healthyAlias: "resolved", unavailableOwner: "unknown", healthyMissingDependency: "DEPS-003",
  });

  // Reconfirm every invocation stayed within synthetic consumer roots and used only public packages.
  assert.ok(fs.realpathSync(modulesLink).startsWith(fs.realpathSync(consumer)));
  assert.ok(fs.realpathSync(rootModulesLink).startsWith(fs.realpathSync(consumer)));
  return records;
}
