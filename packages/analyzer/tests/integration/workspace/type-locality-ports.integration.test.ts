/*
 * @scenario-id monoatlas-analyzer-workspace-type-locality-ports
 * @targets package:analyzer
 * @scenario runs client type rules independently of server profiles and other client controls
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: runs client type rules independently of server profiles and other client controls
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { resolveRepositoryModel } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { runWorkspaceClientAnalysis } from "../../../src/features/analysis/composition/workspace-client-analysis.js";
import { runWorkspaceServerAnalysis } from "../../../src/features/analysis/composition/workspace-server-analysis.js";

const roots: string[] = [];
const typeRules = Object.fromEntries(["TYPE-001", "TYPE-003", "TYPE-004"].map((ruleId) => [ruleId,
  { enabled: true, severity: "error", options: {}, exceptions: [] },
]));

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

function temporaryRoot(prefix: string) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  roots.push(root);
  return root;
}

function writeProject(root: string, files: Record<string, string>, projectRoots: readonly string[]) {
  const fileNames = [];
  for (const [relativeFile, contents] of Object.entries(files)) {
    const filename = path.join(root, relativeFile);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, contents);
    fileNames.push(filename);
  }
  for (const projectRoot of projectRoots) fs.writeFileSync(path.join(root, projectRoot, "tsconfig.json"), JSON.stringify({
    compilerOptions: { strict: true, noEmit: true, module: "NodeNext", moduleResolution: "NodeNext" },
    include: ["src/**/*.ts"],
  }));
  return fileNames;
}

function portFiles(ownerRoot: string) {
  const ports = `${ownerRoot}/src/${ownerRoot.startsWith("apps/") ? "features" : "modules"}/orders/application/ports/order-port.ts`;
  const consumer = `${ownerRoot}/src/${ownerRoot.startsWith("apps/") ? "features" : "modules"}/orders/application/use-cases/find-order.ts`;
  return {
    [ports]: `export interface OrderPort {\n  find(id: string): Promise<OrderResult>;\n}\n\ninterface OrderResult { id: string; }\n\nexport interface PortHelper { label: string; }\n\nexport interface UnusedPort { execute(): void; }\n`,
    [consumer]: `import type { OrderPort, PortHelper } from "../ports/order-port.js";\nexport function findOrder(port: OrderPort, helper: PortHelper) { return [port, helper]; }\n`,
  };
}

function ownerInventory(root: string, application: { id: string; workspaceId: string }, files: readonly string[]) {
  const owner = { kind: "business-unit" as const, applicationId: application.id, unitId: "orders", workspaceId: application.workspaceId };
  return { files: files.map((file: string) => ({ path: path.relative(root, file).split(path.sep).join("/"),
    workspaceId: application.workspaceId, owner })) };
}

type Analysis = Pick<ReturnType<typeof runWorkspaceServerAnalysis>, "diagnostics" | "errors">;

function typeDiagnostics(result: Analysis) {
  return result.diagnostics.filter(({ ruleId }) => ["TYPE-001", "TYPE-003", "TYPE-004"].includes(ruleId));
}

function assertPortLocality(result: Analysis, portFile: string, active: boolean) {
  expect(result.errors).toEqual([]);
  const findings = typeDiagnostics(result).filter(({ location }) => location?.file === portFile);
  const portHelper = findings.find(({ location }) => location?.line === 7);
  const unusedPort = findings.find(({ location }) => location?.line === 9);
  const orderPort = findings.find(({ location }) => location?.line === 1);
  expect(orderPort?.ruleId ?? null).toBe(active ? null : "TYPE-004");
  expect(portHelper?.ruleId).toBe("TYPE-004");
  expect(unusedPort?.ruleId).toBe("TYPE-003");
}

describe("workspace type locality for declared ports", () => {
  it("runs client type rules independently of server profiles and other client controls", async () => {
    const root = temporaryRoot("monoatlas-mixed-port-locality-");
    const repository = repositoryModelConfig({ packages: [], unmanaged: [] });
    repository.tooling.rules = typeRules;
    repository.applications.storefront.architecture.features.orders.extensions["ports-and-adapters"] = true;
    repository.applications.storefront.architecture.features.orders.decisions["ports-and-adapters-layout"] = "flat";
    repository.applications.admin.architecture.features.orders.extensions["ports-and-adapters"] = false;
    repository.applications.admin.rules = { "TYPE-004": { enabled: false, severity: null, options: {}, exceptions: [] } };
    const config = { ...repository, model: resolveRepositoryModel(repository) };
    const inventory: ReturnType<typeof ownerInventory> = { files: [] };
    const projects = [];

    for (const application of config.model.applications.filter(({ profile }) => profile.id === "react-client")) {
      const files = writeProject(root, portFiles(application.root), [application.root]);
      inventory.files.push(...ownerInventory(root, application, files).files);
      projects.push({ path: `${application.root}/tsconfig.json`, workspaceId: application.workspaceId,
        owner: application.owner, fileNames: files });
    }

    const result = await runWorkspaceClientAnalysis({ root, config, inventory, projects,
      command: "lint", eslintArgs: ["--checks-only"] });

    assertPortLocality(result, "apps/storefront/src/features/orders/application/ports/order-port.ts", true);
    expect(typeDiagnostics(result).filter(({ location }) => location?.file?.startsWith("apps/admin/")))
      .toEqual([expect.objectContaining({ ruleId: "TYPE-003" })]);
    const executions = result.execution.filter(({ ruleId }) => ruleId !== undefined && Object.hasOwn(typeRules, ruleId));
    expect(executions).toHaveLength(6);
    expect(executions.find(({ ruleId, owner }) => ruleId === "TYPE-004" && owner.applicationId === "admin")?.status).toBe("disabled");
    expect(executions.filter(({ status }) => status === "completed")).toHaveLength(5);
    expect(executions.every(({ owner }) => owner.applicationId !== undefined && ["storefront", "admin"].includes(owner.applicationId))).toBe(true);
  });

  it.each([true, false])("uses client feature activation for the exact recognized port declaration (active: %s)", async (active) => {
    const root = temporaryRoot("monoatlas-client-port-locality-");
    const repository = repositoryModelConfig({
      apps: [{ id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: ["orders"] }],
      servers: [], packages: [], unmanaged: [],
    });
    repository.tooling.rules = typeRules;
    repository.applications.storefront.architecture.features.orders.extensions["ports-and-adapters"] = active;
    repository.applications.storefront.architecture.features.orders.decisions["ports-and-adapters-layout"] = active ? "flat" : null;
    const config = { ...repository, model: resolveRepositoryModel(repository) };
    const application = config.model.applications[0];
    const files = writeProject(root, portFiles("apps/storefront"), ["apps/storefront"]);
    const project = { path: "apps/storefront/tsconfig.json", workspaceId: application.workspaceId,
      owner: application.owner, fileNames: files };

    const result = await runWorkspaceClientAnalysis({ root, config, inventory: ownerInventory(root, application, files),
      command: "lint", eslintArgs: ["--checks-only"], projects: [project] });

    assertPortLocality(result, "apps/storefront/src/features/orders/application/ports/order-port.ts", active);
  });

  it("keeps server port declarations isolated by application, workspace, and module activation", () => {
    const root = temporaryRoot("monoatlas-server-port-locality-");
    const repository = repositoryModelConfig({
      apps: [],
      servers: [
        { id: "api", workspaceId: "api", root: "services/api", units: ["orders"] },
        { id: "worker", workspaceId: "worker", root: "services/worker", units: ["orders"] },
      ],
      packages: [], unmanaged: [],
    });
    repository.tooling.rules = typeRules;
    repository.applications.api.architecture.modules.orders.portsAndAdapters = true;
    repository.applications.worker.architecture.modules.orders.portsAndAdapters = false;
    delete repository.applications.worker.architecture.modules.orders.portsAndAdaptersLayout;
    const config = { ...repository, model: resolveRepositoryModel(repository) };
    const applications = new Map(config.model.applications.map((application) => [application.id, application]));
    const allFiles = [];
    const projects = [];
    const expected = [];

    for (const [id, active] of [["api", true], ["worker", false]] as const) {
      const application = applications.get(id);
      if (!application) throw new Error(`Missing fixture application ${id}`);
      const files = writeProject(root, portFiles(application.root), [application.root]);
      allFiles.push(...ownerInventory(root, application, files).files);
      projects.push({ path: `${application.root}/tsconfig.json`, workspaceId: application.workspaceId,
        owner: application.owner, fileNames: files });
      expected.push({ file: `${application.root}/src/modules/orders/application/ports/order-port.ts`, active });
    }

    const result = runWorkspaceServerAnalysis({ root, config: { ...config, tooling: { ...repository.tooling, rules: typeRules } },
      inventory: { files: allFiles, nodes: [], issues: [], excluded: [] }, projects,
      graph: { edges: [], nodes: [], errors: [], prerequisites: [], unknown: [] }, command: "repo" });

    expect(result.errors).toEqual([]);
    for (const { file, active } of expected) assertPortLocality(result, file, active);
  });
});
