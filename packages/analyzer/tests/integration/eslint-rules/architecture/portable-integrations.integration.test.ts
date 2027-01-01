/*
 * @scenario-id monoatlas-analyzer-portable-integrations
 * @targets package:analyzer
 * @scenario Resolve the library selection of a package feature or server module.
 * @flow Declare two hosts and two modules → lint matching imports and inspect applications.
 * @expect Selection, roles, engine checks, exceptions and controls remain local to the source owner.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { afterEach, describe, expect, it, vi } from "vitest";

import { drainRuleObservations, ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE } from "#src/features/analysis/infrastructure/eslint/execution-observation.js";
import { localArchitectureRules } from "#src/features/analysis/infrastructure/eslint/local-architecture-plugin.js";
import { createPortableEslintConfigs } from "#src/features/analysis/infrastructure/eslint/portable-eslint-config.js";
import { getRepositoryModelReference } from "#src/features/architecture/composition/repository-model.js";
import { inspectRepositoryModelReference } from "#src/features/architecture/composition/repository-path-inspection.js";
import { createPortableArchitecture, packageLayerDefaults, portableArchitectureIssue, portableScopes, resolvePortableIntegrations, resolveRepositoryModel } from "#src/features/architecture/index.js";

import { repositoryModelConfig } from "../../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { eslintPlugin } from "../eslint-compat.js";

const workflow = createPortableArchitecture({ "workflow-state": true }, { "workflow-engine": "xstate" });
const roots: string[] = [];
function fixture() {
  const config = repositoryModelConfig();
  const off = { portsAndAdapters: false, portsAndAdaptersLayout: null };
  Object.assign(config.packages.domain.policy, {
    layout: "feature-layered", layers: packageLayerDefaults(true),
    features: { orders: { ...off, portable: workflow }, users: off },
  });
  Object.assign(config.applications.api.architecture.modules.orders, { portable: workflow });
  return config;
}

function portableUiOwner(extensions: Parameters<typeof createPortableArchitecture>[0], decisions: Record<string, string> = {}) {
  const config = repositoryModelConfig();
  const off = { portsAndAdapters: false, portsAndAdaptersLayout: null };
  const portable = createPortableArchitecture(extensions, decisions);
  Object.assign(config.packages.domain.policy, {
    layout: "feature-layered", layers: packageLayerDefaults(true),
    features: { orders: { ...off, portable } },
  });
  const pkg = resolveRepositoryModel(config).packages.find((entry) => entry.id === "domain")!;
  return { pkg };
}

function lint(owner: Omit<Parameters<typeof createPortableEslintConfigs>[0], "root">, filename: string, code: string) {
  const root = process.cwd();
  const configs = createPortableEslintConfigs({ root, ...owner });
  return new Linter({ cwd: root }).verify(code, [
    { files: ["**/*.ts"], languageOptions: { parser: tseslint.parser }, plugins: { local: eslintPlugin(localArchitectureRules.rules) } },
    ...configs,
  ], { filename }).map((message) => message.messageId ?? message.message);
}

afterEach(() => {
  vi.unstubAllEnvs();
  drainRuleObservations();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("portable library scopes", () => {
  it("projects hook and state requirements across the owning UI boundary", () => {
    const config = repositoryModelConfig();
    const portable = createPortableArchitecture({ ui: true, react: true }, { "ui-hooks": "directory" });
    Object.assign(config.packages.domain.policy, {
      layout: "feature-layered", layers: packageLayerDefaults(true),
      features: { orders: { portsAndAdapters: false, portsAndAdaptersLayout: null, portable } },
    });
    const excepted = "packages/domain/src/features/orders/ui/tactical-map/use-probe.ts";
    config.tooling.rules["PLACEMENT-001"] = { enabled: false, options: {}, severity: "error", exceptions: [] };
    config.tooling.rules["STATE-011"] = { enabled: true, options: {}, severity: "error", exceptions: [excepted] };
    const reference = getRepositoryModelReference(config);
    for (const directory of ["components", "tactical-map", "hooks"]) {
      const path = `packages/domain/src/features/orders/ui/${directory}/use-probe.ts`;
      const inspection = inspectRepositoryModelReference(reference, path);
      for (const ruleId of ["PLACEMENT-001", "STATE-011"]) {
        expect(inspection.ruleApplications.find((entry) => entry.ruleId === ruleId)).toMatchObject({
          applicability: "applicable", execution: { status: "not-run" },
          controls: ruleId === "PLACEMENT-001" ? { enabled: false } : { enabled: true, exceptions: [excepted] },
        });
      }
    }
  });

  it("recognizes hook and state facts separately from UI path applicability", () => {
    const owner = portableUiOwner({ ui: true, react: true }, { "ui-hooks": "directory" });
    const hook = 'import { useState } from "react"; export function useProbe() { return useState(0); }';
    const plain = "export function probe() { return 0; }";
    const root = "packages/domain/src/features/orders/ui";
    const rules = (filename: string, code: string) => new Linter({ cwd: process.cwd() }).verify(code, [
      { files: ["**/*.ts"], languageOptions: { parser: tseslint.parser }, plugins: { local: eslintPlugin(localArchitectureRules.rules) } },
      ...createPortableEslintConfigs({ root: process.cwd(), ...owner }),
    ], { filename }).map(({ ruleId }) => ruleId);
    for (const directory of ["components", "tactical-map", "hooks"]) {
      const file = `${root}/${directory}/use-probe.ts`;
      const messages = rules(file, hook);
      expect(messages.includes("local/ui-hook-placement")).toBe(directory !== "hooks");
      expect(messages.includes("local/state-011")).toBe(directory !== "hooks");
      expect(rules(file, plain)).not.toContain("local/ui-hook-placement");
      expect(rules(file, plain)).not.toContain("local/state-011");
    }
  });

  it("does not activate React hook decisions or applications for a framework-independent UI", () => {
    const portable = createPortableArchitecture({ ui: true });
    expect(portable.decisions).not.toHaveProperty("ui-hooks");
    expect(portable.decisions).not.toHaveProperty("ui-local-state");
    const config = repositoryModelConfig();
    Object.assign(config.packages.domain.policy, { layout: "layered", portable });
    const pkg = getRepositoryModelReference(config).packages.find((entry) => entry.id === "domain")!;
    expect(pkg.ownerChoices.choices.find(({ id }) => id === "portable")).toMatchObject({
      path: "packages.domain.architecture.decisions.portable", value: portable,
    });
    const ids = pkg.ruleApplications.map(({ ruleId }) => ruleId);
    expect(ids).toContain("STYLE-001");
    expect(ids).not.toContain("PLACEMENT-001");
    expect(ids).not.toContain("STATE-011");
    expect(ids.some((id) => id.startsWith("REACT-"))).toBe(false);
  });

  it("keeps React checks inside the selected UI scope and evaluates local hooks without UI state", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-portable-react-"));
    roots.push(root);
    const owner = portableUiOwner({ ui: true, react: true });
    const configs = createPortableEslintConfigs({ root, ...owner });
    const filename = path.resolve(root, "packages/domain/src/features/orders/ui/components/Panel.tsx");
    const code = 'import { useState } from "react"; export function Panel() { if (Math.random()) useState(0); return <div />; }';
    const result = new Linter({ cwd: root }).verify(code, [
      { files: ["**/*.{ts,tsx}"], languageOptions: { parser: tseslint.parser }, plugins: { local: eslintPlugin(localArchitectureRules.rules) } },
      ...configs,
    ], { filename });

    expect(result.map(({ ruleId }) => ruleId)).toContain("monoatlas-react-hooks/rules-of-hooks");
    expect(result.map(({ ruleId }) => ruleId)).not.toContain("local/state-011");
    expect(portableScopes({ pkg: owner.pkg }).find(({ name }) => name === "orders")?.portable?.extensions["ui-state"]).toBe(false);
  });

  it("gates Query and Zustand checks on the active owner's explicit library and engine choices", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-portable-libraries-"));
    roots.push(root);
    const selected = portableUiOwner({ ui: true, react: true, "client-state": true, "ui-state": true,
      "backend-integration": true, "server-cache": true }, {
      "state-engine": "zustand", "ui-state-engine": "zustand", "server-cache-library": "tanstack-query",
    });
    const inactive = portableUiOwner({ ui: true, react: true }, {});
    const run = (owner: typeof selected, filename: string, code: string) => {
      const configs = createPortableEslintConfigs({ root, ...owner });
      return new Linter({ cwd: root }).verify(code, [
        { files: ["**/*.{ts,tsx}"], languageOptions: { parser: tseslint.parser }, plugins: { local: eslintPlugin(localArchitectureRules.rules) } },
        ...configs,
      ], { filename: path.resolve(root, filename) }).map(({ ruleId }) => ruleId).filter(Boolean);
    };
    const queryFile = "packages/domain/src/features/orders/ui/hooks/use-orders.ts";
    const queryCode = 'import { useQuery } from "@tanstack/react-query"; export function useOrders(teamId: string) { return useQuery({ queryKey: ["orders"], queryFn: () => fetchOrders(teamId) }); }';
    const validQueryCode = 'import { useQuery } from "@tanstack/react-query"; export function useOrders(teamId: string) { return useQuery({ queryKey: ["orders", teamId], queryFn: () => fetchOrders(teamId) }); }';
    const queryViolation = run(selected, queryFile, queryCode);
    expect(queryViolation).toContain("@tanstack/query/exhaustive-deps");
    expect(run(selected, queryFile, validQueryCode)).not.toContain("@tanstack/query/exhaustive-deps");
    expect(run(inactive, queryFile, queryCode)).not.toContain("@tanstack/query/exhaustive-deps");

    const stateFile = "packages/domain/src/features/orders/application/state/store/model.ts";
    const validZustand = 'import { createStore } from "zustand/vanilla"; export const store = createStore(() => ({ count: 0 }));';
    const invalidZustand = 'import { createContext } from "react"; export const store = createContext(0);';
    expect(run(selected, stateFile, validZustand)).not.toContain("local/state-001");
    expect(run(selected, stateFile, invalidZustand)).toContain("local/state-001");
    expect(run(inactive, stateFile, validZustand)).not.toContain("local/state-001");
  });

  it.each(["package", "server"])("distinguishes no selection from a wrong role for %s", (profile) => {
    const model = resolveRepositoryModel(fixture());
    const owner = profile === "server" ? { application: model.applications.find((app) => app.id === "api")! }
      : { pkg: model.packages.find((pkg) => pkg.id === "domain")! };
    const scope = portableScopes(owner).find((entry) => entry.name === "orders")!;
    const code = 'import { createMachine } from "xstate";';
    expect(scope.reference?.nodes.some((node) => node.role === "ui")).toBe(false);
    expect(resolvePortableIntegrations(scope).flatMap(({ packages }) => packages.map(({ name }) => name))).toEqual(["xstate"]);
    expect(lint(owner, scope.layers.application + "/state/workflows/order.ts", code)).toEqual([]);
    expect(lint(owner, scope.layers.infrastructure + "/bad.ts", code)).toEqual(["BOUNDARY-025"]);
    expect(lint(owner, scope.layers.composition + "/bad.ts", 'import { useActor } from "@xstate/react";')).toContain("BOUNDARY-024");
    expect(lint(owner, scope.layers.application + "/state/workflows/bad.ts", code +
      ' createMachine({ states: { open: {}, closed: {} } });')).not.toEqual([]);
    const workflowFile = scope.layers.application + "/state/workflows/order.ts";
    expect(lint(owner, workflowFile, 'import { createActor } from "xstate";')).toContain("violation");
    expect(lint(owner, scope.layers.composition + "/workflow-state/order.ts", 'import { createActor } from "xstate";')).toEqual([]);
    expect(lint(owner, workflowFile, 'import { setup } from "xstate"; setup({}).createMachine({ initial: "open", states: { open: {} } });')).toEqual([]);
    expect(lint(owner, workflowFile, 'import { setup } from "xstate"; setup({}).createMachine({ states: { open: {} } });')).not.toEqual([]);
    expect(lint(owner, workflowFile, 'import { QueryClient } from "@tanstack/query-core";')).toContain("violation");
    expect(lint(owner, workflowFile, 'import { useSelector } from "@xstate/react";')).toContain("reverse");
  });

  it("keeps actor runtimes bound to their own workflow definitions", () => {
    const config = fixture();
    Object.assign(config.packages.domain.policy.features!.users, { portable: workflow });
    const pkg = resolveRepositoryModel(config).packages.find((entry) => entry.id === "domain")!;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-workflow-runtime-"));
    roots.push(root);
    for (const scope of portableScopes({ pkg })) {
      const directory = path.resolve(root, scope.layers.application, "state/workflows");
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(path.join(directory, "definition.ts"), "export const machine = {};");
    }
    const filename = path.resolve(root, "packages/domain/src/features/orders/composition/workflow-state/runtime.ts");
    const verify = (specifier: string) => new Linter({ cwd: root }).verify(
      'import { machine } from "' + specifier + '";', [
        { files: ["**/*.ts"], languageOptions: { parser: tseslint.parser }, plugins: { local: eslintPlugin(localArchitectureRules.rules) } },
        ...createPortableEslintConfigs({ root, pkg }),
      ], { filename }).map(({ ruleId }) => ruleId);
    expect(verify("../../application/state/workflows/definition.js")).toEqual([]);
    expect(verify("../../../users/application/state/workflows/definition.js")).toContain("local/boundary-028");
  });

  it("distinguishes unresolved imports and machine configuration from completed observations", () => {
    vi.stubEnv(ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE, "1");
    const pkg = resolveRepositoryModel(fixture()).packages.find((entry) => entry.id === "domain")!;
    const file = "packages/domain/src/features/orders/application/state/workflows/orders.ts";
    expect(lint({ pkg }, file, 'import { createMachine } from "xstate"; createMachine(config); import(target);')).toEqual([]);
    const unresolved = drainRuleObservations();
    for (const ruleId of ["BOUNDARY-024", "BOUNDARY-025", "XSTATE-001"]) {
      expect(unresolved.find((entry) => entry.ruleId === ruleId)).toMatchObject({
        status: "completed", scope: { coverage: "unknown", paths: [file] },
      });
    }
    expect(lint({ pkg }, file, 'import { createMachine } from "xstate"; createMachine({ initial: "ready", states: { ready: {} } });')).toEqual([]);
    const completed = drainRuleObservations();
    for (const ruleId of ["BOUNDARY-024", "BOUNDARY-025", "STATE-001", "XSTATE-001"]) {
      expect(completed.find((entry) => entry.ruleId === ruleId)).toMatchObject({
        status: "completed", scope: { coverage: "observed", paths: [file] },
      });
    }
    const unknownRole = "packages/domain/src/features/orders/unmapped/source.ts";
    expect(lint({ pkg }, unknownRole, 'import { createMachine } from "xstate";')).toEqual([]);
    expect(drainRuleObservations().find(({ ruleId }) => ruleId === "BOUNDARY-025")).toMatchObject({
      scope: { coverage: "unknown", paths: [unknownRole] },
    });
  });

  it("keeps a sibling feature outside the workflow selection", () => {
    const pkg = resolveRepositoryModel(fixture()).packages.find((entry) => entry.id === "domain")!;
    expect(lint({ pkg }, "packages/domain/src/features/users/composition/use.ts", 'import { setup } from "xstate";')).toEqual(["BOUNDARY-024"]);
  });

  it("D08 checks a reserved path by its current owner's selection and keeps the selected sibling legal", () => {
    const config = fixture();
    const definition = 'import { createMachine } from "xstate"; export const flow = createMachine({ initial: "idle", states: { idle: {} } });';
    const root = "packages/domain/src/features";
    const workflowFile = `${root}/orders/application/state/workflows/orders.ts`;
    const sibling = `${root}/users/application/state/workflows/users.ts`;
    const module = () => resolveRepositoryModel(config).packages.find((entry) => entry.id === "domain")!;
    expect(lint({ pkg: module() }, sibling, definition)).toEqual(["BOUNDARY-024"]);
    expect(lint({ pkg: module() }, workflowFile, definition)).toEqual([]);
    expect(lint({ pkg: module() }, `${root}/orders/infrastructure/flow.ts`, definition)).toEqual(["BOUNDARY-025"]);
    Object.assign(config.packages.domain.policy.features!.orders, { portable: null });
    expect(lint({ pkg: module() }, workflowFile, definition)).toEqual(["BOUNDARY-024"]);
  });

  it("projects effective rules with package controls and independent server exceptions", () => {
    const config = fixture();
    config.tooling.rules["XSTATE-001"] = { enabled: false, options: {}, severity: "error", exceptions: [] };
    const path = "services/api/src/modules/orders/application/state/workflows/order.ts";
    config.applications.api.rules["XSTATE-001"] = { enabled: true, options: {}, severity: "warning", exceptions: [path] };
    const reference = getRepositoryModelReference(config);
    const pkg = reference.packages.find(({ id }) => id === "domain")!;
    const app = reference.applications.find(({ id }) => id === "api")!;
    expect(pkg.ownerChoices.choices.find(({ id }) => id === "portable")?.path)
      .toBe("packages.domain.architecture.features.orders.decisions.portable");
    expect(app.ownerChoices.choices.find(({ id }) => id === "portable")?.path)
      .toBe("applications.api.architecture.modules.orders.decisions.portable");
    expect(pkg.ruleApplications.filter(({ ruleId }) => ruleId === "XSTATE-001")).toMatchObject([
      { repositoryScope: { feature: "orders" }, controls: { enabled: false } },
    ]);
    expect(app.ruleApplications.filter(({ ruleId }) => ruleId === "XSTATE-001")).toMatchObject([
      { repositoryScope: { unitId: "orders" }, controls: { enabled: true, exceptions: [path] } },
    ]);
    expect(app.ruleApplications.map(({ ruleId }) => ruleId)).toEqual(expect.arrayContaining([
      "STATE-001", "STATE-005", "BOUNDARY-027", "BOUNDARY-028", "BOUNDARY-032",
    ]));
    expect(app.ruleApplications.some(({ ruleId }) => ruleId.startsWith("REACT-"))).toBe(false);
  });

  it("does not install the XState provider for a custom workflow engine", () => {
    const config = fixture();
    Object.assign(config.applications.api.architecture.modules.orders, { portable: createPortableArchitecture({ "workflow-state": true }) });
    const application = resolveRepositoryModel(config).applications.find((app) => app.id === "api")!;
    expect(createPortableEslintConfigs({ root: process.cwd(), application }).some((entry) => entry.plugins?.["monoatlas-xstate"])).toBe(false);
    expect(lint({ application }, application.units[0].path + "/application/state/workflows/order.ts",
      'import { createMachine } from "xstate"; createMachine({ states: { open: {} } });')).toEqual(["BOUNDARY-024"]);
  });

  it.each(["flat", "auto"])("requires complete choices and checks explicitly declared %s source roots", (layout) => {
    expect(portableArchitectureIssue({ ...workflow, decisions: {} }, "node-server", "layered")).toContain("workflow-engine");
    expect(portableArchitectureIssue(createPortableArchitecture({ "server-cache": true }), "package", "layered")).toContain("backend-integration");
    expect(portableArchitectureIssue(workflow, "package", "flat")).toContain("sourceRoots");
    const config = repositoryModelConfig();
    Object.assign(config.packages.domain.policy, { layout, portable: { ...workflow, sourceRoots: ["lib"] } });
    const pkg = resolveRepositoryModel(config).packages.find((entry) => entry.id === "domain")!;
    expect(lint({ pkg }, "packages/domain/lib/work.ts", 'import { setup } from "xstate";')).toEqual([]);
    const file = "packages/domain/lib/work.ts";
    expect(lint({ pkg }, file, 'import { createActor } from "xstate";')).toContain("violation");
    expect(lint({ pkg }, file, 'import { QueryClient } from "@tanstack/query-core";')).toContain("violation");
    expect(lint({ pkg }, file, 'import { useSelector } from "@xstate/react";')).toContain("reverse");
    const applications = getRepositoryModelReference(config).packages.find((entry) => entry.id === "domain")!.ruleApplications;
    expect(applications.find(({ ruleId }) => ruleId === "BOUNDARY-025")).toMatchObject({ applicability: "unknown" });
    expect(applications.find(({ ruleId }) => ruleId === "BOUNDARY-028")).toMatchObject({ applicability: "unknown" });
    const owner = { pkg, toolingEntries: ["tools/bootstrap.ts"] };
    for (const filename of ["packages/domain/tools/bootstrap.ts", "packages/domain/vite.config.ts", "packages/domain/eslint.config.js",
      "packages/domain/other/work.test.ts", "packages/contracts/other/work.ts"]) {
      expect(lint(owner, filename, 'import { setup } from "xstate";')).toEqual([]);
    }
    expect(lint({ pkg }, "packages/domain/other/work.ts", 'import { setup } from "xstate";')).toEqual(["BOUNDARY-024"]);
  });
});
