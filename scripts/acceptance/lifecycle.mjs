import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(scriptDirectory, "../..");
const cliPath = path.join(repositoryRoot, "packages/cli/bin/repoatlas.js");
const fixtureDirectory = path.join(scriptDirectory, "fixtures");
const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-acceptance-"));
const timeout = Number(process.env.REPOATLAS_ACCEPTANCE_TIMEOUT_MS ?? 180_000);
const keepOnFailure = process.env.REPOATLAS_ACCEPTANCE_KEEP_ON_FAILURE === "1";
let failed = false;

function command(args, { expectedStatus = 0, timeoutMs = timeout } = {}) {
  const result = spawnSync(process.execPath, [cliPath, ...args], {
    cwd: temporaryRoot,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout: timeoutMs,
    env: { ...process.env, CI: "1", NO_COLOR: "1" },
  });
  if (result.error) throw result.error;
  assert.equal(
    result.status,
    expectedStatus,
    `repoatlas ${args.join(" ")} exited ${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
  return result.stdout.trim();
}

function readJsonOutput(args, options) {
  const output = command(args, options);
  try {
    return JSON.parse(output);
  } catch (error) {
    throw new Error(`Expected JSON from repoatlas ${args.join(" ")}: ${error.message}\n${output}`);
  }
}

function writeFixture(relativePath, fixtureName) {
  const target = path.join(temporaryRoot, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(fixtureDirectory, fixtureName), target);
}

function diagnosticKeys(analysis) {
  return analysis.diagnostics
    .map(({ ruleId, location }) => `${location?.file ?? "<repository>"}:${ruleId}`)
    .sort();
}

function assertNoAnalysisErrors(analysis) {
  assert.deepEqual(analysis.errors, []);
}

function appendRuleControl(ruleId, control) {
  const configPath = path.join(temporaryRoot, ".repoatlas/config.yaml");
  const original = fs.readFileSync(configPath, "utf8");
  const parsed = JSON.parse(original);
  parsed.rules ??= {};
  parsed.rules[ruleId] = typeof control === "boolean" ? control : { enabled: true, severity: null, options: {}, exceptions: [], ...control };
  fs.writeFileSync(configPath, `${JSON.stringify(parsed, null, 2)}\n`);
  return () => fs.writeFileSync(configPath, original);
}

function checkLintSelection() {
  const defaults = readJsonOutput(["check", "--format", "json"]);
  assertNoAnalysisErrors(defaults);
  assert.deepEqual(defaults.diagnostics, []);
  assert.ok(defaults.lint.some(({ name }) => name === "eslint"));
  assert.ok(defaults.lint.some(({ name }) => name === "type-locality"));
  assert.ok(defaults.coverage.rules.find(({ ruleId }) => ruleId === "TYPE-001").executors.every(({ provider }) => provider.selected));

  const eslintOnly = readJsonOutput(["check", "--eslint-only", "--format", "json"]);
  assertNoAnalysisErrors(eslintOnly);
  assert.deepEqual(eslintOnly.diagnostics, []);
  assert.deepEqual(eslintOnly.lint.map(({ name }) => name), ["eslint"]);
  assert.equal(eslintOnly.coverage.rules.find(({ ruleId }) => ruleId === "TYPE-001").status, "command-excluded");

  const checksOnly = readJsonOutput(["lint", "--checks-only", "--format", "json"]);
  assertNoAnalysisErrors(checksOnly);
  assert.deepEqual(checksOnly.diagnostics, []);
  assert.ok(checksOnly.lint.some(({ name }) => name === "type-locality"));
  assert.ok(!checksOnly.lint.some(({ name }) => name === "eslint"));
  assert.ok(checksOnly.coverage.rules.find(({ ruleId }) => ruleId === "TYPE-001").executors.every(({ provider }) => provider.selected));
  assert.equal(checksOnly.coverage.rules.find(({ ruleId }) => ruleId === "BOUNDARY-007").status, "command-excluded");
  console.log("PASS default, ESLint-only, and repository-owned lint checks select the expected executors");
}

function writeModuleExtensionCases(corrected) {
  const files = {
    "client/src/features/orders/domain/extension-esm.mjs": corrected
      ? 'import { value } from "@/features/orders/domain/extension-target.mjs";\nvoid value;\n'
      : 'import { value } from "@/features/orders/domain/extension-target";\nvoid value;\n',
    "client/src/features/orders/domain/extension-commonjs.cjs": corrected
      ? 'import { value } from "@/features/orders/domain/extension-target.cjs";\nvoid value;\n'
      : 'import { value } from "@/features/orders/domain/extension-target";\nvoid value;\n',
    "client/src/features/orders/domain/extension-esm.mts": corrected
      ? 'import { value } from "@/features/orders/domain/extension-target.mjs";\nvoid value;\n'
      : 'import { value } from "@/features/orders/domain/extension-target";\nvoid value;\n',
    "client/src/features/orders/domain/extension-commonjs.cts": corrected
      ? 'import { value } from "@/features/orders/domain/extension-target.cjs";\nvoid value;\n'
      : 'import { value } from "@/features/orders/domain/extension-target";\nvoid value;\n',
    "client/src/features/orders/domain/extension-target.mjs": 'export const value = "esm";\n',
    "client/src/features/orders/domain/extension-target.cjs": 'exports.value = "commonjs";\n',
    "client/src/features/orders/domain/extension-target.mts": 'export const value = "esm-typescript";\n',
    "client/src/features/orders/domain/extension-target.cts": 'export const value = "commonjs-typescript";\n',
  };
  for (const [relativePath, content] of Object.entries(files)) {
    const target = path.join(temporaryRoot, relativePath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
}

function checkModuleExtensions() {
  writeModuleExtensionCases(false);
  const negative = readJsonOutput(["lint", "--eslint-only", "--format", "json"], { expectedStatus: 1 });
  assertNoAnalysisErrors(negative);
  const expected = [
    "client/src/features/orders/domain/extension-commonjs.cjs:IMPORT-001",
    "client/src/features/orders/domain/extension-commonjs.cjs:import-x/no-unresolved",
    "client/src/features/orders/domain/extension-commonjs.cts:IMPORT-001",
    "client/src/features/orders/domain/extension-commonjs.cts:import-x/no-unresolved",
    "client/src/features/orders/domain/extension-esm.mjs:IMPORT-001",
    "client/src/features/orders/domain/extension-esm.mjs:import-x/no-unresolved",
    "client/src/features/orders/domain/extension-esm.mts:IMPORT-001",
    "client/src/features/orders/domain/extension-esm.mts:import-x/no-unresolved",
  ].sort();
  assert.deepEqual(diagnosticKeys(negative), expected);

  writeModuleExtensionCases(true);
  const corrected = readJsonOutput(["lint", "--eslint-only", "--format", "json"]);
  assertNoAnalysisErrors(corrected);
  assert.deepEqual(corrected.diagnostics, []);
  for (const extension of ["mjs", "cjs", "mts", "cts"]) {
    assert.ok(fs.existsSync(path.join(temporaryRoot, `client/src/features/orders/domain/extension-esm.${extension}`))
      || fs.existsSync(path.join(temporaryRoot, `client/src/features/orders/domain/extension-commonjs.${extension}`)));
  }
  fs.rmSync(path.join(temporaryRoot, "client/src/features/orders/domain/extension-esm.mjs"));
  fs.rmSync(path.join(temporaryRoot, "client/src/features/orders/domain/extension-commonjs.cjs"));
  fs.rmSync(path.join(temporaryRoot, "client/src/features/orders/domain/extension-esm.mts"));
  fs.rmSync(path.join(temporaryRoot, "client/src/features/orders/domain/extension-commonjs.cts"));
  fs.rmSync(path.join(temporaryRoot, "client/src/features/orders/domain/extension-target.mjs"));
  fs.rmSync(path.join(temporaryRoot, "client/src/features/orders/domain/extension-target.cjs"));
  fs.rmSync(path.join(temporaryRoot, "client/src/features/orders/domain/extension-target.mts"));
  fs.rmSync(path.join(temporaryRoot, "client/src/features/orders/domain/extension-target.cts"));
  console.log("PASS .mjs, .cjs, .mts, and .cts import extension checks reject missing and accept emitted extensions");
}

try {
  assert.ok(fs.existsSync(cliPath), `CLI entrypoint not found: ${cliPath}`);
  const repositoryInit = spawnSync("git", ["init", "--quiet"], {
    cwd: temporaryRoot,
    encoding: "utf8",
  });
  if (repositoryInit.error) throw repositoryInit.error;
  assert.equal(repositoryInit.status, 0, `git init failed: ${repositoryInit.stderr}`);

  const seed = readJsonOutput(["seed", "--feature", "orders", "--format", "json"]);
  assert.equal(seed.apiVersion, "repoatlas.seed/v2");
  assert.equal(seed.dryRun, false);
  assert.ok(fs.existsSync(path.join(temporaryRoot, ".repoatlas/config.yaml")));
  // Lifecycle acceptance uses the installed workspace stack; packaged consumers
  // are verified independently by the React and Query acceptance suites.
  fs.symlinkSync(path.join(repositoryRoot, "node_modules"), path.join(temporaryRoot, "node_modules"), "junction");
  console.log("PASS seed created the configured orders repository");

  const modelPath = "client/src/features/orders/domain/model.ts";
  const modelFile = path.join(temporaryRoot, modelPath);
  const indexPath = "client/src/features/orders/index.ts";
  const indexFile = path.join(temporaryRoot, indexPath);
  const generatedIndex = fs.readFileSync(indexFile, "utf8");
  const fixtureIndex = fs.readFileSync(path.join(fixtureDirectory, "orders-index.ts"), "utf8");
  writeFixture(modelPath, "domain-model.ts");
  const cleanModel = fs.readFileSync(modelFile);
  fs.writeFileSync(indexFile, `${generatedIndex}\n${fixtureIndex}`);
  const cleanCheck = readJsonOutput(["check", "--format", "json"]);
  assertNoAnalysisErrors(cleanCheck);
  assert.deepEqual(cleanCheck.diagnostics, []);
  console.log("PASS legitimate feature source has no diagnostics");

  checkLintSelection();
  checkModuleExtensions();

  const componentPath = "client/src/features/orders/ui/components/order-component.ts";
  const violationPath = modelPath;
  writeFixture(componentPath, "ui-component.ts");
  fs.writeFileSync(
    modelFile,
    'import { component } from "@/features/orders/ui/components/order-component.js";\nexport const model = (() => { void component; return "order-1"; })();\n',
  );
  const negativeCheck = readJsonOutput(["check", "--format", "json"], { expectedStatus: 1 });
  assertNoAnalysisErrors(negativeCheck);
  const boundaryDiagnostic = negativeCheck.diagnostics.find((item) =>
    item.ruleId === "BOUNDARY-003" && item.location?.file === violationPath,
  );
  assert.deepEqual(diagnosticKeys(negativeCheck), [`${violationPath}:BOUNDARY-003`]);
  assert.ok(boundaryDiagnostic, "expected BOUNDARY-003 for a domain-to-UI import through tsconfig alias");
  assert.equal(boundaryDiagnostic.message, [
    "BOUNDARY-003: Domain must not depend on UI.",
    "Reason: Domain logic must remain independent of presentation frameworks and components.",
    "Fix: Move shared domain concepts into Domain and let UI depend on them, not the other way around.",
  ].join("\n"));
  assert.equal(boundaryDiagnostic.severity, "error");
  console.log("PASS aliased domain-to-UI import reports the expected BOUNDARY-003 diagnostic");

  const restoreConfig = appendRuleControl("BOUNDARY-003", { severity: "warning" });
  try {
    const controlledCheck = readJsonOutput(["check", "--format", "json"]);
    assertNoAnalysisErrors(controlledCheck);
    assert.deepEqual(diagnosticKeys(controlledCheck), [`${violationPath}:BOUNDARY-003`]);
    assert.equal(controlledCheck.diagnostics[0].severity, "warning");
  } finally {
    restoreConfig();
  }
  console.log("PASS configured BOUNDARY-003 warning severity is reflected in check output");

  fs.writeFileSync(modelFile, cleanModel);
  fs.rmSync(path.join(temporaryRoot, componentPath));
  fs.writeFileSync(indexFile, `${generatedIndex}\n${fixtureIndex}`);
  const restoredCheck = readJsonOutput(["check", "--format", "json"]);
  assertNoAnalysisErrors(restoredCheck);
  assert.deepEqual(restoredCheck.diagnostics, []);
  console.log("PASS restored source returns the repository to a clean check");

  const requestPath = "acceptance-add-feature.request.json";
  const planPath = "acceptance-add-feature.plan.json";
  fs.writeFileSync(path.join(temporaryRoot, requestPath), `${JSON.stringify({ kind: "add-feature", feature: "billing" }, null, 2)}\n`);
  const plan = readJsonOutput(["plan", requestPath, "--save", planPath]);
  assert.equal(plan.status, "reviewable");
  assert.ok(plan.operations.some((operation) => operation.path.includes("client/src/features/billing/")));
  const validation = readJsonOutput(["validate-plan", planPath]);
  assert.equal(validation.valid, true);
  const preview = readJsonOutput(["apply", planPath, "--dry-run"]);
  assert.equal(preview.ok, true);
  assert.equal(preview.dryRun, true);
  assert.deepEqual(preview.verification?.errors ?? [], []);
  assert.equal(fs.existsSync(path.join(temporaryRoot, "client/src/features/billing/index.ts")), false);
  const application = readJsonOutput(["apply", planPath]);
  assert.equal(application.ok, true);
  assert.equal(application.dryRun, false);
  assert.deepEqual(application.verification?.errors ?? [], []);
  assert.equal(fs.existsSync(path.join(temporaryRoot, "client/src/features/billing/index.ts")), true);
  const finalCheck = readJsonOutput(["check", "--format", "json"]);
  assertNoAnalysisErrors(finalCheck);
  assert.deepEqual(finalCheck.diagnostics, []);
  console.log("PASS plan, validation, dry-run, apply, and final check complete successfully");
  console.log("Acceptance lifecycle passed.");
} catch (error) {
  failed = true;
  console.error(`Acceptance lifecycle failed in ${temporaryRoot}`);
  throw error;
} finally {
  if (!failed || !keepOnFailure) fs.rmSync(temporaryRoot, { recursive: true, force: true });
  else console.error(`Kept failed acceptance repository at ${temporaryRoot}`);
}
