import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { verifySourceLint } from "./fixtures/source-lint.mjs";
import { repositoryModelConfig } from "./fixtures/repository-model.mjs";
import { appendixBScenarios, assertCompletedEvidenceForPath, assertHasRule, assertNoRule, assertScenarioEqual, scenarioFailures } from "./fixtures/rule-coverage-scenarios.ts";
import { nativeTypeScriptDevDependencies } from "./fixtures/typescript.mjs";
import { packageArchive } from "./package-archive.mjs";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-rule-coverage-"));
const consumer = path.join(scratch, "consumer");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const workspaces = {
  web: { root: "apps/web", source: "src/features/orders" },
  api: { root: "apps/api", source: "src/modules/orders" },
  lib: { root: "packages/lib", source: "src/features/orders" },
};
const checks = [];
const sourcePath = id => `${workspaces[id].root}/${workspaces[id].source}`;
assert.deepEqual(appendixBScenarios.map(({ id }) => id), ["F03", "F04", "F05", "F06", "F07", "F08", "F09"]);

function run(executable, args, cwd = consumer, statuses = [0]) {
  const result = spawnSync(executable, args, {
    cwd, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: 240_000,
    env: { ...process.env, CI: "1", NO_COLOR: "1", npm_config_audit: "false", npm_config_fund: "false" },
  });
  if (result.error) throw result.error;
  assert.ok(statuses.includes(result.status), `${executable} ${args.join(" ")} exited ${result.status}\n${result.stdout}\n${result.stderr}`);
  return result.stdout ?? "";
}

function write(relative, contents) {
  const filename = path.join(consumer, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
  return relative;
}

const json = value => `${JSON.stringify(value, null, 2)}\n`;
function configFor({ ports = false, apiException = null, apiControls = {}, selectReactQuery = false } = {}) {
  const config = repositoryModelConfig({
    apps: [{ id: "web", workspaceId: "web", root: workspaces.web.root, units: ["orders"] }],
    servers: [{ id: "api", workspaceId: "api", root: workspaces.api.root, units: ["orders"] }],
    packages: [{ id: "lib", workspaceId: "lib", root: workspaces.lib.root, name: "@example/lib", capabilities: ["browser", "node"] }],
    unmanaged: [],
  });
  config.applications.api.architecture.modules.orders = { portsAndAdapters: true, portsAndAdaptersLayout: "flat" };
  const pkg = config.packages.lib.policy;
  pkg.layout = "feature-layered";
  pkg.layers = Object.fromEntries(["domain", "application", "infrastructure", "composition", "ui"]
    .map(layer => [layer, `src/features/{feature}/${layer}`]));
  pkg.sourceEntrypoints = ["src/index.ts", "src/peer.ts"];
  pkg.facade = { explicitExports: false, stableNames: false, directEntries: true };
  pkg.features = { orders: { portsAndAdapters: ports, portsAndAdaptersLayout: ports ? "flat" : null, publicEntries: ["extra.ts"] } };
  if (selectReactQuery) pkg.features.orders.portable = {
    extensions: { "backend-integration": true, "server-cache": true, "workflow-state": false, "client-state": false, "ui-state": false, ui: true, react: true },
    decisions: { "api-operations": "flat", "api-contracts": "colocated", "cache-invalidation": "colocated", "server-cache-library": "tanstack-query", "ui-hooks": "directory", "ui-model": "colocated", "ui-model-mappers": "colocated", "ui-model-formatters": "colocated", "ui-local-state": "components" },
    sourceRoots: [],
  };
  config.externalPackages = { "@tanstack/react-query": { version: "5.0.0", entries: { ".": { capabilities: ["browser", "node"], kind: "runtime" } } } };
  config.tooling.tools.knip.enabled = false;
  config.tooling.typescript.projects = Object.values(workspaces).map(({ root }) => `${root}/tsconfig.json`);
  config.tooling.tools.typecheck.projects = [...config.tooling.typescript.projects];
  config.tooling.typescript.lintProject = "tsconfig.json";
  config.tooling.typescript.manifest = ["apps/*/src/**/*.ts", "packages/*/src/**/*.ts"];
  if (apiException) config.tooling.rules["API-001"] = { enabled: true, severity: "error", options: {}, exceptions: [apiException] };
  for (const [ruleId, control] of Object.entries(apiControls)) {
    config.tooling.rules[ruleId] = { enabled: true, severity: "error", options: {}, exceptions: [], ...control };
  }
  return config;
}

function writeConfig(options) {
  write(".monoatlas/config.yaml", json(configFor(options)));
}

function createFixture() {
  fs.mkdirSync(consumer, { recursive: true });
  write("package.json", json({ name: "monoatlas-rule-coverage-consumer", private: true, type: "module", workspaces: ["apps/*", "packages/*"], dependencies: { "@tanstack/react-query": "5.0.0" }, devDependencies: nativeTypeScriptDevDependencies }));
  write("tsconfig.json", json({ compilerOptions: { strict: true, module: "NodeNext", moduleResolution: "NodeNext", noEmit: true }, include: ["apps/**/*.ts", "packages/**/*.ts"] }));
  write(".gitignore", "!**/application/ports/out/\n!**/infrastructure/adapters/out/\n");
  for (const [id, { root, source }] of Object.entries(workspaces)) {
    write(`${root}/package.json`, json({ name: `@example/${id}`, private: true, type: "module", dependencies: { "@tanstack/react-query": "5.0.0" } }));
    write(`${root}/tsconfig.json`, json({ compilerOptions: { strict: true, rootDir: "src", outDir: "dist", module: "NodeNext", moduleResolution: "NodeNext" }, include: ["src/**/*.ts"] }));
    const base = `${root}/${source}/`;
    write(`${root}/${id === "api" ? "src/modules/users" : "src/features/users"}/index.ts`, "export const user = 1;\n");
    write(`${base}infrastructure/db.ts`, "export const db = 1;\n");
    write(`${base}application/ports/db-port.ts`, "export interface DbPort { read(): number }\n");
    write(`${base}domain/id.ts`, "export const id = 1;\n");
    write(`${base}domain/pass.ts`, 'export { id } from "./id.js";\n');
    write(`${base}domain/foreign.ts`, 'export { user } from "../../users/index.js";\n');
    write(`${base}domain/types/types.ts`, "export const bad = 1;\n");
    write(`${base}application/check.ts`, `export const x = 1 as unknown as string;\nPromise.resolve(1);\nif (Promise.resolve(true)) console.log(x);\n[1].filter(async () => true);\nexport const y = {...Promise.resolve(1)};\n[1].forEach(async () => {});\n`);
    write(`${base}infrastructure/adapters/db-adapter.ts`, 'import type { DbPort } from "../../application/ports/db-port.js";\nexport function createDbAdapter(): DbPort { return { read(){return 1;} }; }\n');
    write(`${base}infrastructure/lib.ts`, 'import { useQuery } from "@tanstack/react-query";\nexport const q = useQuery;\n');
    write(`${base}index.ts`, 'export { createDbAdapter } from "./infrastructure/adapters/db-adapter.js";\nexport { db } from "./infrastructure/db.js";\nexport { id as alias } from "./domain/pass.js";\nexport * from "./domain/id.js";\n');
    if (id === "lib") {
      write(`${base}extra.ts`, 'export * from "./infrastructure/db.js";\n');
      write(`${root}/src/index.ts`, 'export * from "./peer.js";\n');
      write(`${root}/src/peer.ts`, 'export { id } from "./features/orders/domain/id.js";\n');
    }
  }
  writeConfig();
}

function diagnostics(result, ruleIds, file) {
  return result.diagnostics.filter(item => ruleIds.includes(item.ruleId) && (!file || item.location?.file === file));
}

try {
  createFixture();
  const tarballs = ["analyzer", "cli"].map(name => packageArchive(name, scratch).filename);
  run(npm, ["install", "--no-audit", "--no-fund", "--no-save", "--no-package-lock",
    ...(process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []), ...tarballs, "@tanstack/react-query@5.0.0"]);
  const consumerRequire = createRequire(path.join(consumer, "package.json"));
  const analyzerPath = consumerRequire.resolve("@monoatlas/analyzer");
  const cliPath = path.join(consumer, "node_modules/@monoatlas/cli/bin/matlas.js");
  assert.ok(fs.existsSync(cliPath), "consumer must execute the installed CLI package");
  const { analyzeRepository } = await import(pathToFileURL(analyzerPath).href);
  const inspection = JSON.parse(run(process.execPath, [cliPath, "inspect-rule", "API-001", "--format", "json", "--full"]));
  assert.equal(inspection.apiVersion, "monoatlas.rule-inspection/v4", "installed CLI inspection must expose the versioned rule contract");
  assert.equal(inspection.rule.id, "API-001");
  assert.ok(inspection.rule.summary, "inspection must expose a stable rule summary");
  checks.push("installed CLI inspection exposes API-001 requirement metadata");

  for (const ruleId of ["API-022", "API-023", "API-024"]) {
    const inspection = JSON.parse(run(process.execPath, [cliPath, "inspect-rule", ruleId, "--format", "json", "--full"]));
    assert.equal(inspection.apiVersion, "monoatlas.rule-inspection/v4", `${ruleId} inspection must expose the versioned rule contract`);
    assert.equal(inspection.rule.id, ruleId);
    assert.ok(inspection.rule.summary, `${ruleId} inspection must expose a stable rule summary`);
    assert.ok(inspection.rule.reason && inspection.rule.fix, `${ruleId} inspection must explain the requirement and repair`);
  }
  checks.push("installed CLI inspection exposes API-022–024 requirement metadata");

  const analyze = async (command = "check", status = 0, expectedUnresolved = null) => {
    for (const project of configFor().tooling.typescript.projects) {
      execFileSync(process.execPath, [path.join(consumer, "node_modules/@typescript/native/bin/tsc"), "--noCheck", "-p", path.join(consumer, project)], { cwd: consumer, timeout: 120_000 });
    }
    const apiResult = await analyzeRepository({ root: consumer, command, cacheDirectory: null });
    if (expectedUnresolved) {
      assert.deepEqual(apiResult.errors.map(({ stage, code, field, specifier }) => ({ stage, code, field, specifier })), [
        { stage: "workspace-resolver", code: "unresolved", field: expectedUnresolved.file, specifier: expectedUnresolved.specifier },
      ], `public analyzer must preserve only the expected unresolved-module evidence: ${JSON.stringify(apiResult.errors)}`);
    } else assert.deepEqual(apiResult.errors, [], `public analyzer must complete: ${JSON.stringify(apiResult.errors)}`);
    const cliResult = JSON.parse(run(process.execPath, [cliPath, command, "--format", "json", "--full"], consumer, [status]));
    if (expectedUnresolved) {
      assert.deepEqual(cliResult.errors.map(({ stage, code, field, specifier }) => ({ stage, code, field, specifier })), [
        { stage: "workspace-resolver", code: "unresolved", field: expectedUnresolved.file, specifier: expectedUnresolved.specifier },
      ], "installed CLI must preserve only the expected unresolved-module evidence");
    } else assert.deepEqual(cliResult.errors, [], "installed CLI must complete without tool errors");
    return { api: apiResult, cli: cliResult };
  };

  // F03: package ownership of a private infrastructure file is independent of port selection.
  for (const ports of [false, true]) {
    writeConfig({ ports });
    const { api, cli } = await analyze("check", 1);
    const file = `${sourcePath("lib")}/index.ts`;
    for (const result of [api, cli]) {
      assertHasRule(result, "API-001", file, `F03: API-001 must cover package private infrastructure (ports=${ports})`, 2);
      assertHasRule(result, "BOUNDARY-042", `${sourcePath("api")}/index.ts`, "E4: server ports adapter export is independently covered", 1);
      if (ports) assertHasRule(result, "BOUNDARY-042", file, "E4: package ports adapter export is independently covered", 1);
    }
    checks.push(`F03 package API-001 with ports=${ports}: installed analyzer and CLI`);
  }
  write(`${sourcePath("lib")}/index.ts`, 'export { id } from "./domain/id.js";\n');
  write(`${sourcePath("lib")}/extra.ts`, 'export { id } from "./domain/id.js";\n');
  writeConfig();
  const cleanPackage = await analyze("check", 1);
  for (const result of [cleanPackage.api, cleanPackage.cli]) {
    assertNoRule(result, "API-001", `${sourcePath("lib")}/index.ts`, "F03 clean package entry must pass");
    assertNoRule(result, "API-001", `${sourcePath("lib")}/extra.ts`, "F03 clean secondary entry must pass");
  }
  checks.push("F03 clean package entry control passes");
  write(`${sourcePath("lib")}/index.ts`, 'export { db } from "./infrastructure/db.js";\n');
  write(`${sourcePath("lib")}/extra.ts`, 'export * from "./infrastructure/db.js";\n');
  writeConfig({ apiException: `${sourcePath("lib")}/index.ts` });
  const excepted = await analyze("check", 1);
  for (const result of [excepted.api, excepted.cli]) {
    assertNoRule(result, "API-001", `${sourcePath("lib")}/index.ts`, "F03 exact path exception must suppress only its matching package application");
    assertHasRule(result, "API-001", `${sourcePath("api")}/index.ts`, "F03 package exception must leave the server finding active");
  }
  checks.push("F03 exact exception suppresses the matching package path while retaining the server finding");

  // F04/F05: server module boundaries and package secondary entry have distinct targets.
  writeConfig();
  const serverIndex = `${sourcePath("api")}/index.ts`;
  const { api, cli } = await analyze("check", 1);
  for (const result of [api, cli]) {
    assertHasRule(result, "API-002", serverIndex, "F04: server pass-through must be diagnosed");
    assertHasRule(result, "API-003", serverIndex, "F04: server wildcard export must be diagnosed");
    assertHasRule(result, "API-004", serverIndex, "F04: server renamed export must be diagnosed");
    assertHasRule(result, "API-005", `${sourcePath("api")}/domain/foreign.ts`, "F04: server file exposing a foreign module symbol must be diagnosed");
    assertHasRule(result, "API-003", `${sourcePath("lib")}/extra.ts`, "F05: additional package feature entry must be checked");
    assertHasRule(result, "API-020", `${sourcePath("lib")}/extra.ts`, "F05: named-exports requirement applies to every feature entry");
    assertNoRule(result, "API-003", "packages/lib/src/index.ts", "F05: package distribution facade is a distinct boundary");
    assertHasRule(result, "BOUNDARY-073", "packages/lib/src/index.ts", "F05: package distribution facade peer re-export requires explicit opt-in");
    assertHasRule(result, "BOUNDARY-070", "packages/lib/src/peer.ts", "F05: package distribution peer must not bypass its feature entry");
    for (const ownerId of ["web", "api", "lib"]) {
      assertCompletedEvidenceForPath(result, "QUALITY-001", ownerId, `${sourcePath(ownerId)}/application/check.ts`,
        `E4: QUALITY-001 must have a completed source record for ${ownerId}`);
    }
  }
  checks.push("F04 server API-002–005 and F05 package feature entry vs distribution facade");

  // F06: two source exports on different lines remain distinct; duplicate traces of each are merged.
  const serverInfra = `${sourcePath("api")}/infrastructure/db.ts`;
  for (const result of [api, cli]) {
    const exports = diagnostics(result, ["API-001"], serverIndex);
    assertScenarioEqual(exports.filter(item => item.location?.line === 2).length, 1, "F06: same db export must produce one API-001");
    assertScenarioEqual(exports.filter(item => item.location?.line === 1).length, 1, "F06: separate adapter export remains independently reported");
  }
  assert.ok(fs.existsSync(path.join(consumer, serverInfra)));
  checks.push("F06 server same-fact API-001 deduplication preserves independent export facts");

  write(serverIndex, 'export { id } from "./domain/id.js";\n');
  const cleanModule = await analyze("check", 1);
  for (const result of [cleanModule.api, cleanModule.cli]) {
    for (const ruleId of ["API-002", "API-003", "API-004", "API-005"]) {
      assertNoRule(result, ruleId, serverIndex, `F04 clean module entry control must pass ${ruleId}`);
    }
  }
  checks.push("F04 direct owned module entry control passes");

  // API-022–024 cover imports and forwarding inside a package feature. Keep
  // the public entry, composition, and private adapter in the installed
  // consumer so the normal repository check resolves the complete chain.
  const packageFeature = sourcePath("lib");
  const featureEntry = `${packageFeature}/index.ts`;
  const compositionCopy = `${packageFeature}/composition/copy.ts`;
  const compositionAlias = `${packageFeature}/composition/alias.ts`;
  const compositionForward = `${packageFeature}/composition/forward.ts`;
  const privateAdapter = `${packageFeature}/infrastructure/adapters/db-adapter.ts`;
  write(featureEntry, 'export { copy } from "./composition/copy.js";\n');
  write(compositionCopy, 'import * as ns from "../infrastructure/adapters/db-adapter.js";\nexport const copy = ns.foo;\n');
  write(compositionAlias, 'import { foo as importedFoo } from "../infrastructure/adapters/db-adapter.js";\nexport const alias = importedFoo;\n');
  write(compositionForward, 'export { user } from "../../users/index.js";\n');
  write(privateAdapter, 'export const foo = 1;\n');
  const { api: apiChain, cli: cliChain } = await analyze("check", 1);
  for (const result of [apiChain, cliChain]) {
    assertHasRule(result, "API-001", featureEntry, "feature entry must not expose a private infrastructure adapter");
    assertHasRule(result, "API-002", featureEntry, "API-002 must recognize pass-through from the feature entry");
    assertHasRule(result, "API-022", compositionCopy, "API-022 must recognize an internal namespace import");
    assertHasRule(result, "API-023", compositionAlias, "API-023 must recognize an internal import alias");
    assertHasRule(result, "API-024", compositionCopy, "API-024 must recognize a copied namespace export from a non-entry file");
    assertHasRule(result, "API-005", compositionForward, "API-005 must recognize a direct foreign-module re-export");
    assertNoRule(result, "API-024", compositionForward, "a direct re-export remains governed by API-005");
    assertNoRule(result, "API-024", featureEntry, "API-024 applies to non-entry files, leaving public entry forwarding to its own requirements");
  }
  checks.push("API-022–024 inspect internal namespace imports, aliases, and copied exports in the package chain");

  // Two modules may expose the same imported name. The aliases and exception
  // must be evaluated per source file, without merging those import bindings.
  const collision = `${packageFeature}/composition/collision.ts`;
  write(`${packageFeature}/infrastructure/adapters/other-adapter.ts`, 'export const foo = 2;\n');
  write(collision, 'import { foo as adapterFoo } from "../infrastructure/adapters/db-adapter.js";\nimport { foo as otherFoo } from "../infrastructure/adapters/other-adapter.js";\nexport const copy = adapterFoo;\nexport const otherCopy = otherFoo;\n');
  const collisionResult = await analyze("check", 1);
  for (const result of [collisionResult.api, collisionResult.cli]) {
    assert.equal(diagnostics(result, ["API-023"], collision).length, 2,
      "API-023 must recognize both aliased imports when two imported names collide");
    assert.equal(diagnostics(result, ["API-024"], collision).length, 2,
      "API-024 must resolve each copied export from its actual aliased import despite the name collision");
    assertHasRule(result, "API-001", featureEntry, "a same-name import from another adapter must not change the resolved feature export target");
    assertHasRule(result, "API-002", featureEntry, "a same-name import from another adapter must not change pass-through ownership");
  }
  checks.push("same-name imports remain separate API-023 bindings and do not redirect API-001/API-002 or API-024 ownership");

  writeConfig({ apiControls: { "API-023": { exceptions: [collision] } } });
  const exceptedCollision = await analyze("check", 1);
  for (const result of [exceptedCollision.api, exceptedCollision.cli]) {
    assertNoRule(result, "API-023", collision, "API-023 exception must suppress both imports in the matching collision file");
    assertHasRule(result, "API-023", compositionAlias, "API-023 exception must leave the separate alias finding active");
    assert.equal(diagnostics(result, ["API-024"], collision).length, 2,
      "API-023 exception must leave both independent API-024 copy findings active");
  }
  checks.push("API-023 path exception suppresses both colliding imports without suppressing independent rules");

  writeConfig({ apiControls: {
    "API-022": { enabled: false },
    "API-023": { enabled: false },
  } });
  const { api: importRulesOffApi, cli: importRulesOffCli } = await analyze("check", 1);
  for (const result of [importRulesOffApi, importRulesOffCli]) {
    assertNoRule(result, "API-022", compositionCopy, "API-022 must be independently controllable");
    assertNoRule(result, "API-023", compositionAlias, "API-023 must be independently controllable");
    assertHasRule(result, "API-024", compositionCopy, "disabling import rules must leave API-024 active");
    assertHasRule(result, "API-001", featureEntry, "disabling import rules must leave entry privacy active");
    assertHasRule(result, "API-002", featureEntry, "disabling import rules must leave entry pass-through policy active");
  }
  checks.push("API-022 and API-023 controls can disable both import-shape rules while API-024 remains active");

  writeConfig({ apiControls: { "API-024": { enabled: false } } });
  const { api: indirectRuleOffApi, cli: indirectRuleOffCli } = await analyze("check", 1);
  for (const result of [indirectRuleOffApi, indirectRuleOffCli]) {
    assertNoRule(result, "API-024", compositionCopy, "API-024 must be independently controllable");
    assertHasRule(result, "API-022", compositionCopy, "disabling API-024 must leave API-022 active");
    assertHasRule(result, "API-023", compositionAlias, "disabling API-024 must leave API-023 active");
    assertHasRule(result, "API-001", featureEntry, "disabling API-024 must leave entry privacy active");
    assertHasRule(result, "API-002", featureEntry, "disabling API-024 must leave entry pass-through policy active");
  }
  checks.push("API-024 is independently controlled while both import-shape rules remain active");

  // F07/F08 are recorded as differential rows even when the changed profile is not yet supported.
  // These assertions require source-provider execution, not an inline mocked provider.
  for (const result of [api, cli]) {
    for (const ownerId of ["web", "api", "lib"]) {
      const ownerCheck = `${sourcePath(ownerId)}/application/check.ts`;
      const ownerTypes = `${sourcePath(ownerId)}/domain/types/types.ts`;
      assertHasRule(result, "TYPESCRIPT-003", ownerCheck, `F07: ${ownerId} must report the syntax cast check`);
      for (const ruleId of ["TYPE-002", "TYPE-006", "TYPE-007"]) {
        assertHasRule(result, ruleId, ownerTypes, `F07: ${ownerId} must report ${ruleId} on the type source`);
      }
      for (const ruleId of ["TYPESCRIPT-001", "TYPESCRIPT-004", "TYPESCRIPT-005", "TYPESCRIPT-006", "TYPESCRIPT-007"]) {
        assertHasRule(result, ruleId, ownerCheck, `F07: typed ${ownerId} source must be checked for ${ruleId}`);
      }
    }
  }
  const tsFile = `${sourcePath("api")}/application/check.ts`;
  write(tsFile, "void Promise.resolve(1);\n");
  const typedControl = await analyze("check", 1);
  for (const result of [typedControl.api, typedControl.cli]) {
    assert.deepEqual(diagnostics(result, ["TYPESCRIPT-001", "TYPESCRIPT-004", "TYPESCRIPT-005", "TYPESCRIPT-006", "TYPESCRIPT-007"], tsFile), [], "F07: handled Promise control must pass");
  }
  write(tsFile, `export const x = 1 as unknown as string;\nPromise.resolve(1);\nif (Promise.resolve(true)) console.log(x);\n[1].filter(async () => true);\nexport const y = {...Promise.resolve(1)};\n[1].forEach(async () => {});\n`);
  const relative = `${sourcePath("api")}/application/relative.ts`;
  write(relative, 'import { id } from "../domain/id";\nexport const value = id;\n');
  const relativeResults = await analyze("check", 1, { file: relative, specifier: "../domain/id" });
  assertHasRule(relativeResults.api, "IMPORT-001", relative, "F08: server source extension requirement must be diagnosed");
  assertHasRule(relativeResults.cli, "IMPORT-001", relative, "F08: installed CLI must report the same source extension issue");
  write(relative, 'import { id } from "../domain/id.js";\nexport const value = id;\n');
  const resolvedControl = await analyze("check", 1);
  for (const result of [resolvedControl.api, resolvedControl.cli]) {
    assertNoRule(result, "IMPORT-001", relative, "F08: explicit emitted extension must pass");
  }
  checks.push("F07 typed server Promise cases and F08 missing extension via real installed providers");

  // F09: an actual package integration use requires selection and a role-correct location.
  const integration = `${sourcePath("lib")}/infrastructure/lib.ts`;
  const before = await analyze("check", 1);
  for (const result of [before.api, before.cli]) {
    assertHasRule(result, "BOUNDARY-024", integration, "F09: using an undeclared package integration must require an explicit selection");
  }
  fs.rmSync(path.join(consumer, integration));
  const compositionUse = `${sourcePath("lib")}/composition/query.ts`;
  write(compositionUse, 'import { useQuery } from "@tanstack/react-query";\nexport const q = useQuery;\n');
  writeConfig({ selectReactQuery: true });
  const selected = await analyze("check", 1);
  for (const result of [selected.api, selected.cli]) {
    assertNoRule(result, "BOUNDARY-024", compositionUse, "F09: selected integration must clear the missing-selection requirement");
    assertNoRule(result, "BOUNDARY-025", compositionUse, "F09: selected integration use in composition must pass");
  }
  fs.rmSync(path.join(consumer, compositionUse));
  write(integration, 'import { useQuery } from "@tanstack/react-query";\nexport const q = useQuery;\n');
  const wrongRole = await analyze("check", 1);
  for (const result of [wrongRole.api, wrongRole.cli]) {
    assertNoRule(result, "BOUNDARY-024", integration, "F09: selected integration must clear the missing-selection requirement");
    assertHasRule(result, "BOUNDARY-025", integration, "F09: selected integration used outside composition must be diagnosed");
  }
  checks.push("F09 dependency-only use requires selection; selected use passes in composition and fails in infrastructure");

  await verifySourceLint({ analyze, cliPath, configFor, consumer, json, run, sourcePath, workspaces, write });
  checks.push("Native production rules, controls, owner evidence, inspection, TypeScript emit and graph agree");

  const failures = scenarioFailures();
  console.log(JSON.stringify({ result: failures.length ? "failed" : "passed", consumer: "installed analyzer + CLI", checks, failures }, null, 2));
  if (failures.length) process.exitCode = 1;
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
