/*
 * @scenario-id monoatlas-analyzer-analysis-operation-contracts
 * @targets package:analyzer
 * @scenario Checks explicit operation declarations and included YAML documents.
 * @flow Resolve owner controls → select files → inspect findings and execution evidence.
 * @expect Exceptions stay local and unavailable sources produce unknown coverage.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { checkOperationContracts } from "#src/features/analysis/application/check-operation-contracts.js";
import { createOperationCollector } from "#src/features/analysis/infrastructure/operation-contracts/collect.js";
import { inspectRepositoryModelPath } from "#src/features/architecture/composition/repository-model.js";
import { resolveRepositoryConfig } from "#src/features/configuration/domain/resolve-config.js";
import { loadConfig } from "#src/features/configuration/infrastructure/files/load-config.js";
import { getControlCoverage } from "#src/features/inspection/domain/control-coverage.js";
import { validateRuleConfiguration } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

import { explicitFixtureConfig } from "../../../../../tests/support/explicit-fixture-config.js";

const file = "client/src/features/orders/application/read.ts";
const sibling = "client/src/features/orders/application/write.ts";
const examples = {
  "API-013": { operation: "send", implementation: "search" },
  "API-014": { adapter: "read" },
  "API-016": { adapter: "connect", port: "Port" },
  "API-017": { requestFile: file, requestType: "Request", dispatcher: "handle" },
  "API-018": { requestFile: file, requestType: "Request", dispatcher: "read", operation: "list", expectedDecoder: "parseList" },
  "API-019": { variant: "desktop", channel: "update", bridgeExport: "bridge", handlerFile: file, dispatcher: "handle" },
  "BOUNDARY-064": { hostOperations: [{ file, type: "Updater", methods: ["install"] }] },
  "BOUNDARY-065": { layer: "application", transportErrors: [{ file, symbol: "HttpError", kind: "constructor" }] },
  "BOUNDARY-066": { role: "composition", businessStorage: [{ file, type: "Database", methods: ["execute"] }] },
  "BOUNDARY-067": { host: "node" },
  "BOUNDARY-068": { keys: ["locale"], writer: "client/src/store.ts" },
  "BOUNDARY-069": { applicationRoot: "client/src", applicationEntrypoints: ["client/src/index.ts"] },
  "PLACEMENT-004": { expectedLayer: "domain", policies: [{ name: "ranks", operations: ["delete"], decisions: ["owner"] }] },
  "PLACEMENT-005": { mutations: ["add"], operations: ["invite"] },
  "QUALITY-003": { rules: ["@ts-ignore"] },
};
type OperationInput = Parameters<typeof checkOperationContracts>[1];
type OperationScope = OperationInput["scope"];
type OperationCollector = Parameters<typeof checkOperationContracts>[0];
type OperationCheck = Parameters<ReturnType<OperationCollector>>[0];
const full: OperationScope = { full: true };
const controls = (overrides: Record<string, unknown> = {}) => Object.fromEntries(Object.entries(examples).map(([id, fields]) =>
  [id, { enabled: true, severity: "info", exceptions: [sibling],
    options: { entries: [{ file, ...fields }, { file: sibling, ...fields }] }, ...overrides }]));
const fixture = (rules: Record<string, unknown>) => explicitFixtureConfig({ applicationRoot: "client", rules });
const execute = (config: ReturnType<typeof resolveRepositoryConfig>, collector: OperationCollector, selected = true, scope: OperationScope = full) =>
  checkOperationContracts(collector, { root: config.root, config, selected, scope, projects: [] });

describe("explicit operation applications", () => {
  it("uses the same declarations for inspection, selection, exceptions and incomplete execution", () => {
    const rules = controls();
    validateRuleConfiguration(lintMessageRegistry, rules);
    const authored = fixture(rules);
    const config = resolveRepositoryConfig(authored, "/repo");
    const inspected = inspectRepositoryModelPath(authored, file);
    const unavailable = getControlCoverage({ definitions: Object.values(lintMessageRegistry).flatMap(Object.values),
      rules: Object.keys(rules), path: file, availableExecutors: [] });
    const output = execute(config, () => () => ({ unknown: "Dynamic dispatch." }));
    expect(output.errors).toEqual([]);
    expect(output.diagnostics).toEqual([]);
    expect(output.unknown).toHaveLength(Object.keys(rules).length);
    for (const id of Object.keys(rules)) {
      expect(inspected.ruleApplications.filter(({ ruleId }) => ruleId === id)).toMatchObject([{
        applicability: "applicable", target: { paths: [file] }, controls: { severity: "info" }, execution: { status: "not-run" },
      }]);
      expect(unavailable.rules.find(({ ruleId }) => ruleId === id)?.status).toBe("unavailable");
      expect(output.execution.filter(({ ruleId }) => ruleId === id)).toMatchObject([
        { status: "completed", scope: { coverage: "unknown", paths: [file] } }, { status: "excepted" },
      ]);
    }
    const failIfCalled = () => () => { throw new Error("Unselected operation executed"); };
    expect(execute(config, failIfCalled, false).execution.every(({ status }) => status === "not-selected")).toBe(true);
    expect(execute(config, failIfCalled, true, { full: false, selectedWorkspaceIds: ["other"] })
      .execution.every(({ status }) => status === "not-selected")).toBe(true);
    const disabled = resolveRepositoryConfig(fixture(controls({ enabled: false })), "/repo");
    expect(execute(disabled, failIfCalled).execution.every(({ status }) => status === "disabled")).toBe(true);
    expect(execute(resolveRepositoryConfig(fixture({}), "/repo"), failIfCalled).execution).toEqual([]);
  });

  it("retains incomplete coverage when another operation in the same source passes", () => {
    const operation = { file, ...examples["API-013"] };
    const control = controls()["API-013"];
    control.options.entries = [operation, { ...operation, implementation: "other" }];
    const config = resolveRepositoryConfig(fixture({ "API-013": control }), "/repo");
    for (const dynamic of ["search", "other"]) {
      const result = execute(config, () => ({ entry }: OperationCheck) =>
        entry.implementation === dynamic ? { unknown: "Dynamic dispatch." } : { facts: { forwarded: true } });
      expect(result.execution).toMatchObject([{ status: "completed", scope: { paths: [file], coverage: "unknown" } }]);
      expect(result.unknown).toHaveLength(1);
    }
  });

  it("honors owner controls, surfaces a missing source and checks included YAML without changing it", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "operation-contracts-"));
    try {
      const authored = fixture({ "QUALITY-003": { ...controls({ exceptions: [] })["QUALITY-003"] } });
      authored.applications.client.rules["QUALITY-003"] = { enabled: true, severity: "error", options: {}, exceptions: [] };
      fs.mkdirSync(path.join(root, path.dirname(file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), "// @ts-ignore\nexport const data = 1;\n");
      fs.mkdirSync(path.join(root, ".monoatlas/config"), { recursive: true });
      const tooling = JSON.stringify(authored.tooling).replace('"ignores":', '"ignores": &scope ')
        .replace('"rules":', '"rules": &scope ');
      fs.writeFileSync(path.join(root, ".monoatlas/config/tooling.yaml"), tooling);
      fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"),
        JSON.stringify({ ...authored, tooling: "include" }).replace('"include"', "!include config/tooling.yaml"));
      const documentCheck = (path: string) => inspectRepositoryModelPath(authored, path)
        .ruleApplications.find(({ ruleId }) => ruleId === "TOOLING-013");
      expect(documentCheck(".monoatlas/config.yaml")).toMatchObject({ applicability: "applicable" });
      expect(documentCheck(".monoatlas/config/tooling.yaml")).toMatchObject({ applicability: "unknown" });
      expect(documentCheck(file)).toBeUndefined();
      const output = execute(loadConfig(root), createOperationCollector);
      expect(output.errors).toEqual([]);
      expect(output.unknown).toMatchObject([{ rule: "QUALITY-003", path: sibling }]);
      expect(output.diagnostics).toMatchObject([
        { ruleId: "QUALITY-003", severity: "error", location: { file } },
        { ruleId: "TOOLING-013", severity: "warning", location: { file: ".monoatlas/config/tooling.yaml" } },
      ]);
      expect(fs.readFileSync(path.join(root, ".monoatlas/config/tooling.yaml"), "utf8")).toBe(tooling);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});
