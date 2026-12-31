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
import { getRepositoryModelReference, inspectRepositoryModelPath } from "#src/features/architecture/composition/repository-model.js";
import { loadConfig } from "#src/features/configuration/composition/operations/node.js";
import { resolveRepositoryConfig } from "#src/features/configuration/domain/resolve-config.js";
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

  it("expands UI owners for execution and single-file inspection without duplicating overlaps", () => {
    const ui = "client/src/features/orders/ui/order.tsx";
    const hook = "client/src/features/orders/ui/hooks/use-order.ts";
    const other = "client/src/features/orders/application/read.ts";
    const host = { file: ui, type: "Updater", methods: ["install"] };
    const entry = { uiOwner: { applicationId: "client", feature: "orders" }, hostOperations: [host] };
    const rules = { "BOUNDARY-064": { enabled: true, severity: "error", exceptions: [hook], options: { entries: [entry, { file: ui, hostOperations: [host] }] } } };
    validateRuleConfiguration(lintMessageRegistry, rules);
    const authored = fixture(rules);
    const config = resolveRepositoryConfig(authored, "/repo");
    const projected = getRepositoryModelReference(authored).applications.find(({ id }) => id === "client")!;
    expect(projected.ruleApplications?.some(({ ruleId, target }) => ruleId === "BOUNDARY-064" && target.paths.length === 0)).toBe(true);
    const withoutInventory = execute(config, () => () => ({ facts: { role: "ui", calls: [] } }));
    expect(withoutInventory.unknown).toMatchObject([{ rule: "BOUNDARY-064", reason: "UI source inventory is unavailable." }]);
    expect(withoutInventory.execution.some(({ scope }) => scope.paths.length === 0 && scope.coverage === "unknown")).toBe(true);
    const inventory = { nodes: [], files: [ui, hook, other].map((path) => ({ path, workspaceId: "client" })), issues: [], excluded: [] };
    const output = checkOperationContracts(() => () => ({ facts: { role: "ui", calls: [{ line: 1, column: 1, view: "Order", operation: "install" }] } }),
      { root: config.root, config, selected: true, scope: full, projects: [], inventory });
    expect(output.diagnostics).toHaveLength(1);
    expect(output.diagnostics[0].location?.file).toBe(ui);
    expect(output.execution).toMatchObject([{ status: "completed", scope: { paths: [ui] } }, { status: "excepted" }]);
    expect(inspectRepositoryModelPath(authored, ui).ruleApplications.filter(({ ruleId }) => ruleId === "BOUNDARY-064")).toHaveLength(2);
    expect(inspectRepositoryModelPath(authored, hook).ruleApplications.filter(({ ruleId }) => ruleId === "BOUNDARY-064")).toHaveLength(1);
    expect(inspectRepositoryModelPath(authored, other).ruleApplications.filter(({ ruleId }) => ruleId === "BOUNDARY-064")).toHaveLength(0);
    const foreign = fixture({ "BOUNDARY-064": { ...rules["BOUNDARY-064"], options: { entries: [{ ...entry, uiOwner: { applicationId: "client", feature: "missing" } }] } } });
    expect(() => inspectRepositoryModelPath(foreign, ui)).toThrow(/unknown or out-of-scope UI owner/);
    for (const invalid of [{ ...entry, file: ui }, { hostOperations: [host] }]) {
      expect(() => validateRuleConfiguration(lintMessageRegistry, { "BOUNDARY-064": { ...rules["BOUNDARY-064"], options: { entries: [invalid] } } })).toThrow(/BOUNDARY-064/);
    }
  });

  it("checks new owner UI sources with the real typed collector", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "operation-owner-"));
    const ui = "client/src/features/orders/ui/hooks/use-orders.ts";
    const host = "client/src/features/orders/application/host.ts";
    try {
      for (const file of [ui, host]) fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, host), "export interface Host { confirm(): void }\n");
      fs.writeFileSync(path.join(root, ui), 'import type { Host } from "../../application/host"; export function useOrders(host: Pick<Host, "confirm">) { host.confirm(); }');
      const rules = { "BOUNDARY-064": { enabled: true, severity: "error", exceptions: [], options: { entries: [{
        uiOwner: { applicationId: "client", feature: "orders" }, hostOperations: [{ file: host, type: "Host", methods: ["confirm"] }],
      }] } } };
      const authored = fixture(rules);
      const config = resolveRepositoryConfig(authored, root);
      const inventory = { nodes: [], files: [ui, host].map((path) => ({ path, workspaceId: "client" })), issues: [], excluded: [] };
      const output = checkOperationContracts(createOperationCollector, { root, config, selected: true, scope: full, projects: [], inventory });
      expect(output.errors).toEqual([]);
      expect(output.unknown).toEqual([]);
      expect(output.diagnostics).toMatchObject([{ ruleId: "BOUNDARY-064", location: { file: ui }, evidence: { operation: "confirm" } }]);
      expect(output.execution).toMatchObject([{ status: "completed", scope: { paths: [ui], coverage: "observed" } }]);
      expect(inspectRepositoryModelPath(authored, ui).ruleApplications.some(({ ruleId }) => ruleId === "BOUNDARY-064")).toBe(true);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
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
