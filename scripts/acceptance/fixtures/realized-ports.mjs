import { loadInstalledAnalyzer } from "./installed-analyzer.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { resolvePackageManager } from "../package-manager.mjs";
import { nativeTypeScriptDevDependencies } from "./typescript.mjs";

/** Exercise installed port definition, use, binding, overlap, and exception behavior. */
export async function verifyRealizedPorts({ installer }) {
  const consumer = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-realized-ports-"));
  const write = (name, value) => {
    const file = path.join(consumer, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, value);
    return file;
  };
  const load = (name) => loadInstalledAnalyzer(installer, name);
  const run = (args, statuses = [0, 1]) => {
    const result = spawnSync(process.execPath, [cli, ...args, "--format", "json", "--full"], {
      cwd: consumer, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 180_000,
      env: { ...process.env, CI: "1", NO_COLOR: "1" },
    });
    if (result.error) throw result.error;
    assert.ok(statuses.includes(result.status), `${args.join(" ")}\n${result.stdout}\n${result.stderr}`);
    return JSON.parse(result.stdout);
  };
  const configure = async (update) => {
    const { readRepositoryConfig } = await load("@monoatlas/analyzer/config");
    const parsed = readRepositoryConfig(consumer);
    const config = structuredClone(parsed.authored ?? parsed.parsed);
    update(config);
    write(".monoatlas/config.yaml", `${JSON.stringify(config, null, 2)}\n`);
  };
  const cli = path.join(installer, "node_modules/@monoatlas/cli/bin/matlas.js");

  try {
    const architecture = await load("@monoatlas/analyzer/architecture");
    const config = architecture.materializeRepositoryConfig();
    config.workspaces = { client: { root: "client", manifest: "client/package.json" } };
    config.applications = { client: {
      workspaceId: "client", profile: { id: "react-client", version: 1 }, units: ["orders"],
      architecture: architecture.materializeArchitecture({ version: 2,
        extensions: { "ports-and-adapters": true }, decisions: { "ports-and-adapters-layout": "flat" } },
      { featureNames: ["orders"] }),
      testing: null, scaffolding: null, rules: {},
    } };
    config.packages = {};
    config.unmanaged = {};
    config.tooling.typescript.projects = [".monoatlas/tsconfig.json", "client/tsconfig.json"];
    config.tooling.typescript.lintProject = null;
    config.tooling.tools.typecheck.projects = ["client/tsconfig.json"];
    fs.mkdirSync(path.join(consumer, ".monoatlas"), { recursive: true });
    write("package.json", JSON.stringify({ name: "realized-ports-consumer", private: true, type: "module", workspaces: ["client"],
      devDependencies: nativeTypeScriptDevDependencies }));
    write("client/package.json", JSON.stringify({ name: "realized-ports-client", private: true, type: "module" }));
    write(".monoatlas/tsconfig.json", JSON.stringify({ files: ["./tsconfig-anchor.ts"], references: [] }));
    write(".monoatlas/tsconfig-anchor.ts", "export {};\n");
    write("client/tsconfig.json", JSON.stringify({ compilerOptions: { strict: true, noEmit: true,
      module: "NodeNext", moduleResolution: "NodeNext", types: [] }, include: ["src/**/*.ts"] }));
    write(".monoatlas/config.yaml", `${JSON.stringify(config, null, 2)}\n`);
    const npm = resolvePackageManager("npm");
    const installedCompiler = spawnSync(npm.executable, [...npm.args, "install", "--offline", "--no-audit", "--no-fund",
      "--no-package-lock", "--no-save"], { cwd: consumer, encoding: "utf8", timeout: 180_000,
      env: { ...process.env, CI: "1" } });
    if (installedCompiler.error) throw installedCompiler.error;
    assert.equal(installedCompiler.status, 0, `install native TypeScript in isolated consumer\n${installedCompiler.stdout}\n${installedCompiler.stderr}`);

    const feature = "client/src/features/orders";
    const port = `${feature}/application/ports/store-port.ts`;
    const useCase = `${feature}/application/use-cases/save-order.ts`;
    const adapter = `${feature}/infrastructure/adapters/store-adapter.ts`;
    const composition = `${feature}/composition/wire.ts`;
    const findings = (report, ruleId) => report.diagnostics.filter(({ ruleId: id }) => id === ruleId);
    const records = (report, ruleId) => report.execution.records.filter(({ ruleId: id, owner }) => id === ruleId && owner?.unitId === "orders");
    const portSnapshot = (report) => ({
      diagnostics: report.diagnostics.filter(({ ruleId }) => ["API-027", "API-028", "BOUNDARY-077"].includes(ruleId))
        .map(({ ruleId, location, message }) => ({ ruleId, location, message })),
      records: report.execution.records.filter(({ ruleId, owner }) => owner?.unitId === "orders" &&
        ["API-027", "API-028", "BOUNDARY-077"].includes(ruleId)).map(({ ruleId, status, evidence }) => ({
          ruleId, status, assessment: evidence?.assessment?.status, facts: evidence?.assessment?.evidence,
        })).sort((left, right) => left.ruleId.localeCompare(right.ruleId)),
    });
    const check = () => {
      const report = run(["check", "--checks-only"]);
      assert.deepEqual(report.errors, []);
      return report;
    };

    write(port, "export {};\n");
    const empty = check();
    assert.equal(findings(empty, "API-027").length, 1, "an observed empty owned port boundary must report API-027");
    assert.equal(findings(empty, "API-028").length, 0);
    assert.equal(findings(empty, "BOUNDARY-077").length, 0);
    assert.ok(records(empty, "API-027").some(({ status, evidence }) => status === "completed" && evidence.assessment.status === "observed"));
    assert.ok(records(empty, "API-028").some(({ status, evidence }) => status === "not-applicable" && evidence.assessment.status === "not-applicable"));
    assert.ok(records(empty, "BOUNDARY-077").some(({ status, evidence }) => status === "not-applicable" && evidence.assessment.status === "not-applicable"));

    write(port, "export interface StorePort { save(): void }\n");
    write(useCase, `import type { StorePort } from "../ports/store-port.js";\nexport function saveOrder(store: StorePort) {}\n`);
    const unused = check();
    assert.equal(findings(unused, "API-027").length, 0);
    assert.equal(findings(unused, "API-028").length, 1, "type-only declaration must not count as production use");
    const unusedFile = findings(unused, "API-028")[0].location.file;
    assert.equal(unusedFile, port, "the owner root must occur exactly once in the repository path");
    assert.ok(fs.statSync(path.join(consumer, unusedFile)).isFile());
    assert.equal(findings(unused, "BOUNDARY-077").length, 0);
    await configure((target) => {
      target.tooling.rules["API-028"] = { enabled: true, severity: "error", options: {}, exceptions: [port] };
    });
    const useExcepted = check();
    assert.equal(findings(useExcepted, "API-028").length, 0);
    assert.ok(records(useExcepted, "API-028").some(({ status }) => status === "excepted"));
    await configure((target) => {
      target.tooling.rules["API-028"] = { enabled: true, severity: "error", options: {}, exceptions: [] };
    });

    const accessor = `${feature}/ui/hooks/use-store.ts`;
    const consumerFile = `${feature}/ui/hooks/use-save.ts`;
    write(port, `interface HostStore { save(): void; reset(): void }
export type StorePort = Pick<HostStore, "save"> & { label: string };
`);
    write(accessor, `import type { StorePort } from "../../application/ports/store-port.js";
const store: StorePort = { save() {}, label: "orders" };
export function useStore(): StorePort { return store; }
`);
    const consume = (body) => write(consumerFile, `import type { StorePort } from "../../application/ports/store-port.js";
import { useStore } from "./use-store.js";
export function useSave() { const store = useStore(); ${body} }
export function useSaveFrom(resources: { port: StorePort }) { const { port: store } = resources; ${body} }
`);
    consume("store.save();");
    const picked = check();
    assert.equal(findings(picked, "API-027").length, 0);
    assert.equal(findings(picked, "API-028").length, 0);
    const calls = records(picked, "API-028").flatMap(({ status, evidence }) => status === "completed"
      ? evidence.assessment.evidence.filter(({ site, relation }) =>
        site?.file === consumerFile && relation === "production-port-invocation")
      : []);
    assert.equal(calls.length, 2);
    const inspected = run(["inspect", port]);
    assert.ok(inspected.ruleApplications.some(({ ruleId, applicability }) =>
      ruleId === "API-028" && applicability === "applicable"));
    consume("void store.save;");
    const disconnected = check();
    assert.equal(findings(disconnected, "API-028").length, 1);
    fs.rmSync(path.join(consumer, accessor));
    fs.rmSync(path.join(consumer, consumerFile));
    write(port, "export interface StorePort { save(): void }\n");

    write(useCase, `import type { StorePort } from "../ports/store-port.js";\nexport function saveOrder(store: StorePort) { store.save(); }\n`);
    write(adapter, `import type { StorePort } from "../../application/ports/store-port.js";\nexport const store: StorePort = { save() {} };\n`);
    write(composition, `import { saveOrder } from "../application/use-cases/save-order.js";\nimport { store } from "../infrastructure/adapters/store-adapter.js";\nexport function wire() { saveOrder(store); }\n`);
    const bound = check();
    assert.equal(findings(bound, "API-027").length, 0);
    assert.equal(findings(bound, "API-028").length, 0, "production invocation must satisfy API-028");
    assert.equal(findings(bound, "BOUNDARY-077").length, 0, "compatible production provider must satisfy BOUNDARY-077");
    assert.ok(records(bound, "API-028").some(({ status, scope }) => status === "completed" && scope.coverage === "observed"));
    assert.ok(records(bound, "BOUNDARY-077").some(({ status, scope }) => status === "completed" && scope.coverage === "observed"));
    const repeated = check();
    assert.deepEqual(portSnapshot(repeated), portSnapshot(bound), "repeated full analysis must preserve port evidence");

    write(port, "export interface StorePort { save(input?: string): void }\n");
    const freshAfterTypeChange = check();
    const affectedAfterTypeChange = run(["check", "--checks-only", "--affected", port]);
    assert.deepEqual(affectedAfterTypeChange.errors, []);
    assert.deepEqual(portSnapshot(affectedAfterTypeChange), portSnapshot(freshAfterTypeChange),
      "affected analysis after changing the host port type must match a fresh full analysis");
    assert.equal(records(affectedAfterTypeChange, "API-028").length, 1, "the production consumer must be rerun for the changed host type");
    assert.equal(records(affectedAfterTypeChange, "BOUNDARY-077").length, 1, "the production binding consumer must be rerun for the changed host type");

    const missing = `${feature}/composition/missing.ts`;
    write(missing, `import { saveOrder } from "../application/use-cases/save-order.js";\nexport function missing() { saveOrder(); }\n`);
    await configure((target) => {
      target.tooling.rules["BOUNDARY-063"] = { enabled: true, severity: "error", options: { entries: [] }, exceptions: [] };
    });
    const unbound = check();
    assert.equal(findings(unbound, "BOUNDARY-077").length, 1, "a missing required production argument must report BOUNDARY-077");
    assert.equal(findings(unbound, "BOUNDARY-063").length, 0);
    await configure((target) => {
      target.tooling.rules["BOUNDARY-077"] = { enabled: true, severity: "error", options: {}, exceptions: [missing] };
    });
    const bindingExcepted = check();
    assert.equal(findings(bindingExcepted, "BOUNDARY-077").length, 0);
    assert.ok(records(bindingExcepted, "BOUNDARY-077").some(({ status }) => status === "excepted"));
    await configure((target) => {
      target.tooling.rules["BOUNDARY-077"] = { enabled: true, severity: "error", options: {}, exceptions: [] };
      target.tooling.rules["BOUNDARY-063"] = { enabled: true, severity: "error", options: { entries: [{ file: missing, export: "missing" }] }, exceptions: [] };
    });
    const overlap = check();
    assert.equal(findings(overlap, "BOUNDARY-063").length, 1);
    assert.equal(findings(overlap, "BOUNDARY-077").length, 0, "BOUNDARY-077 must not duplicate a cause owned by BOUNDARY-063");
    assert.ok(records(overlap, "BOUNDARY-077").some(({ status, evidence }) => status === "completed" &&
      evidence.assessment.evidence.some(({ relation }) => relation === "required-port-binding-missing")));

    return { scenarios: 5, rules: ["API-027", "API-028", "BOUNDARY-077"],
      overlap: "BOUNDARY-063 suppresses duplicate BOUNDARY-077 finding",
      g07: { repeatedFullRunMatched: true, changedHostTypePath: port, affectedMatchedFresh: true,
        affectedPortConsumers: records(affectedAfterTypeChange, "API-028").length + records(affectedAfterTypeChange, "BOUNDARY-077").length } };
  } finally {
    fs.rmSync(consumer, { recursive: true, force: true });
  }
}
