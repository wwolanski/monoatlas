/*
 * @scenario-id monoatlas-analyzer-workspace-server-analysis-controls
 * @targets package:analyzer
 * @scenario produces real import and effect facts for each newly split rule
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: produces real import and effect facts for each newly split rule
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createServerArchitecture, getDisabledHttpRuntimeOptions, resolveRepositoryModel } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { runWorkspaceServerAnalysis } from "../../../src/features/analysis/composition/workspace-server-analysis.js";

const rules = ["BOUNDARY-047", "BOUNDARY-048", "BOUNDARY-049", "BOUNDARY-050", "BOUNDARY-051",
  "BOUNDARY-052", "BOUNDARY-053", "BOUNDARY-054", "BOUNDARY-055", "BOUNDARY-056", "BOUNDARY-057", "BOUNDARY-058"];
const appRoot = "services/api";
const sourceRoot = `${appRoot}/src/modules`;
const files: Record<string, string> = {
  "BOUNDARY-047": `${sourceRoot}/orders/presentation/route.ts`,
  "BOUNDARY-048": `${sourceRoot}/orders/infrastructure/impl.ts`,
  "BOUNDARY-049": `${sourceRoot}/orders/domain/config.ts`,
  "BOUNDARY-050": `${sourceRoot}/orders/application/config.ts`,
  "BOUNDARY-051": `${sourceRoot}/orders/domain/private-use.ts`,
  "BOUNDARY-052": `${appRoot}/src/shared/common.ts`,
  "BOUNDARY-053": `${sourceRoot}/orders/domain/wiring.ts`,
  "BOUNDARY-054": `${sourceRoot}/orders/domain/presentation.ts`,
  "BOUNDARY-055": `${sourceRoot}/orders/application/presentation.ts`,
  "BOUNDARY-056": `${sourceRoot}/orders/infrastructure/server.ts`,
  "BOUNDARY-057": `${sourceRoot}/orders/index.ts`,
  "BOUNDARY-058": `${sourceRoot}/billing/register-http.ts`,
};
const targets = {
  "BOUNDARY-047": `${sourceRoot}/orders/infrastructure/db.ts`,
  "BOUNDARY-048": `${sourceRoot}/orders/presentation/route.ts`,
  "BOUNDARY-051": `${sourceRoot}/billing/register-http.ts`,
  "BOUNDARY-052": `${sourceRoot}/orders/domain/order.ts`,
  "BOUNDARY-053": `${appRoot}/src/app/assembly/index.ts`,
  "BOUNDARY-054": `${sourceRoot}/orders/presentation/view.ts`,
  "BOUNDARY-055": `${sourceRoot}/orders/presentation/view.ts`,
  "BOUNDARY-057": `${sourceRoot}/orders/register-http.ts`,
};

type AnalysisInput = Parameters<typeof runWorkspaceServerAnalysis>[0];
let root: string;
let tooling: AnalysisInput["config"]["tooling"];
let model: ReturnType<typeof resolveRepositoryModel>;
let inventory: AnalysisInput["inventory"];
let graph: AnalysisInput["graph"];

function run(ruleControls = {}) {
  return runWorkspaceServerAnalysis({ root,
    config: { model, tooling: { ...tooling, rules: ruleControls, ignores: [] } },
    inventory, graph, command: "repo" });
}

describe("workspace server rule controls", () => {
  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-server-controls-"));
    const raw = repositoryModelConfig({ apps: [], servers: [{ id: "api", workspaceId: "api", root: appRoot, units: ["orders", "billing"] }], packages: [], unmanaged: [] });
    Object.assign(raw.applications.api, { architecture: createServerArchitecture({ units: ["orders", "billing"], portsAndAdapters: false }) });
    raw.applications.api.architecture.fastify = {
      version: 1,
      registration: "explicit",
      entry: { file: "src/app/assembly/index.ts", export: "buildApp" },
      options: getDisabledHttpRuntimeOptions(),
      modules: { billing: "src/modules/billing/register-http.ts" },
      autoloadEntries: [],
      routes: [],
    };
    model = resolveRepositoryModel(raw);
    tooling = raw.tooling;
    const owner = (unitId: string) => ({ kind: "business-unit" as const, applicationId: "api", unitId, workspaceId: "api" });
    inventory = { nodes: [], excluded: [], issues: [], files: Object.values(files).filter((file) => file !== files["BOUNDARY-058"])
      .concat(`${sourceRoot}/orders/register-http.ts`).map((file) => ({ path: file, workspaceId: "api",
      owner: file.includes("/shared/") ? owner("orders") : owner(file.includes("/billing/") ? "billing" : "orders") })) };
    for (const file of Object.values(files).filter((entry) => entry !== files["BOUNDARY-058"])
      .concat(`${sourceRoot}/orders/register-http.ts`)) {
      const absolute = path.join(root, file);
      fs.mkdirSync(path.dirname(absolute), { recursive: true });
      const source = file === files["BOUNDARY-049"]
        ? "export const endpoint = process.env.API_ENDPOINT;\n"
        : file === files["BOUNDARY-050"]
          ? "export const retries = process.env.RETRY_COUNT;\n"
          : file === files["BOUNDARY-056"]
            ? 'import fastify from "fastify";\nexport const server = fastify();\n'
            : file === files["BOUNDARY-057"]
              ? 'export { default } from "./register-http.js";\n'
              : file === `${sourceRoot}/orders/register-http.ts`
                ? "export default async function registerOrders() {}\n"
            : "export const value = 1;\n";
      fs.writeFileSync(absolute, source);
    }
    const edges = [
      ...Object.entries(targets).map(([ruleId, target]) => ({ path: files[ruleId], sourceTarget: target, target,
        specifier: "./target.js", status: "resolved", kind: "value" as const, runtime: "value", line: 1, column: 1 })),
      { path: files["BOUNDARY-057"], sourceTarget: targets["BOUNDARY-057"], target: targets["BOUNDARY-057"],
        specifier: "./register-http.js", form: "re-export", status: "resolved", kind: "value" as const, runtime: "value", line: 1, column: 1 },
      { path: files["BOUNDARY-056"], specifier: "fastify", status: "resolved", kind: "value" as const, runtime: "value", line: 1, column: 1 },
    ];
    graph = { nodes: [], errors: [], prerequisites: [], edges, unknown: [] };
  });

  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  it("produces real import and effect facts for each newly split rule", () => {
    const result = run();
    const observed = new Set(result.diagnostics.map(({ ruleId }) => ruleId));
    for (const ruleId of rules) expect(observed.has(ruleId), `${ruleId} should be active`).toBe(true);
  });

  it.each(rules)("honors disable, warning, and file exception controls for %s", (ruleId) => {
    const baseline = run();
    const baselineForRule = baseline.diagnostics.filter((diagnostic) => diagnostic.ruleId === ruleId);
    expect(baselineForRule.length).toBeGreaterThan(0);

    const disabled = run({ [ruleId]: { enabled: false } });
    expect(disabled.diagnostics.some((diagnostic) => diagnostic.ruleId === ruleId)).toBe(false);
    expect(disabled.diagnostics.some((diagnostic) => diagnostic.ruleId !== ruleId)).toBe(true);

    const warning = run({ [ruleId]: { severity: "warning" } });
    expect(warning.diagnostics.find((diagnostic) => diagnostic.ruleId === ruleId)?.severity).toBe("warning");

    const exceptionPaths = ruleId === "BOUNDARY-051" ? [files[ruleId], files["BOUNDARY-057"]] : [files[ruleId]];
    const excepted = run({ [ruleId]: { exceptions: exceptionPaths } });
    expect(excepted.diagnostics.some((diagnostic) => diagnostic.ruleId === ruleId)).toBe(false);
    expect(excepted.diagnostics.some((diagnostic) => diagnostic.ruleId !== ruleId)).toBe(true);
  });
});
