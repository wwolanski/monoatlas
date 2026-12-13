/*
 * @scenario-id monoatlas-analyzer-architecture-ui-state-actions-seed-source
 * @targets package:analyzer
 * @scenario generates named actions in the selected $actions layout for $engine
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: generates named actions in the selected $actions layout for $engine
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { createSeedDesign, createSeedProject } from "#src/public/architecture.js";

function generated({ engine = "react", actions = "colocated", selectors = "colocated", excluded = [] as { nodeId: string; owner: string }[], root = "client", examples = [] as { id: string; owner: string }[], starters = true } = {}) {
  return createSeedProject(createSeedDesign({
    applications: { client: { kind: "react-client", root } },
    featureNames: ["orders"],
    architecture: {
      extensions: { "ui-state": true },
      decisions: {
        "ui-state-engine": engine,
        "ui-state-binding": "hooks",
        "ui-state-access": "actions",
        "ui-state-actions": actions,
        "ui-state-selectors": selectors,
      },
    },
    selection: { excluded, starters, examples },
  }));
}

const files = (project: ReturnType<typeof generated>) => Object.fromEntries(project.entries.filter((entry) => entry.kind === "file")
  .map((entry) => [entry.path, entry.content!]));

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function records(value: unknown): Record<string, unknown>[] {
  assert.ok(Array.isArray(value) && value.every(isRecord));
  return value;
}

function hasMethods<K extends string>(value: unknown, ...keys: K[]): value is Record<K, (...args: unknown[]) => unknown> {
  return isRecord(value) && keys.every((key) => typeof value[key] === "function");
}

async function loadGeneratedModule(source: string): Promise<unknown> {
  const javascript = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const generatedModule: unknown = await import(`data:text/javascript;base64,${Buffer.from(javascript).toString("base64")}`);
  return generatedModule;
}

function materializeAndCheck(project: ReturnType<typeof generated>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-ui-state-actions-"));
  try {
    for (const entry of project.entries) {
      const filename = path.join(root, entry.path);
      if (entry.kind === "directory") fs.mkdirSync(filename, { recursive: true });
      else if (entry.kind === "file") {
        fs.mkdirSync(path.dirname(filename), { recursive: true });
        fs.writeFileSync(filename, entry.content!);
      }
    }
    fs.symlinkSync(path.resolve("node_modules"), path.join(root, "node_modules"), "junction");
    const cli = path.resolve("packages/cli/bin/matlas.js");
    const result = spawnSync(process.execPath, [cli, "check", "--format", "json", "--full"], {
      cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024,
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    const report: unknown = JSON.parse(result.stdout);
    assert.ok(isRecord(report) && isRecord(report.execution));
    const diagnostics = records(report.diagnostics);
    expect(report.status).toBe("partial");
    expect(report.errors).toEqual([]);
    expect(diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    expect(diagnostics.filter((diagnostic) => diagnostic.ruleId === "DEPS-002").map(({ evidence }) => {
      assert.ok(isRecord(evidence) && isRecord(evidence.item));
      return evidence.item.name;
    })).toEqual(project.design.selection.starters === false ? ["@testing-library/user-event"] : []);
    expect(report.unknown).toEqual([]);
    expect(records(report.execution.records).filter(({ status }) => status === "failed" || status === "unknown")).toEqual([]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

describe("UI-state action layout seed runtime", () => {
  it.each(["react", "zustand"].flatMap((engine) => ["colocated", "directory"].map((actions) => ({ engine, actions }))))(
    "generates named actions in the selected $actions layout for $engine", ({ engine, actions }) => {
    const output = files(generated({ engine, actions }));
    const model = engine === "react"
      ? output["client/src/features/orders/ui/state/store/state.ts"]
      : output["client/src/features/orders/ui/state/store/state.ts"];
    const actionPath = "client/src/features/orders/ui/state/actions/actions.ts";

    expect(model).toBeTruthy();
    const actionFile = output[actionPath];
    const hookFile = output["client/src/features/orders/ui/hooks/ui-state/use-ui-state.ts"];
    const marker = engine === "react" ? "export function editDraft" : "export function createUiStateActions";
    const colocatedMarker = engine === "react" ? "export function editDraft" : "actions: {";
    expect(actionFile?.includes(marker) ?? false).toBe(actions === "directory");
    expect(model.includes(engine === "react" ? "export function editDraft" : "actions: {")).toBe(actions === "colocated");
    expect(model.includes("createUiStateActions(set)")).toBe(engine === "zustand" && actions === "directory");
    expect(model.includes("@/features/orders/ui/state/actions/actions.js")).toBe(engine === "zustand" && actions === "directory");
    expect(hookFile?.includes("@/features/orders/ui/state/actions/actions.js") ?? false).toBe(engine === "react" && actions === "directory");
    expect(model.includes(colocatedMarker)).toBe(actions === "colocated");
  });

  it.each(["colocated", "directory"].flatMap((selectors) => ["colocated", "directory"].map((actions) => ({ selectors, actions }))))(
    "keeps selector layout independent from action layout ($selectors selectors, $actions actions)", ({ selectors, actions }) => {
    const output = files(generated({ engine: "react", selectors, actions }));
    const source = output["client/src/features/orders/ui/hooks/ui-state/use-ui-state.ts"];
    expect(source.includes("state/selectors/selectors.js")).toBe(selectors === "directory");
    expect(source.includes("state/actions/actions.js")).toBe(actions === "directory");
    expect(source.includes("state/store/state.js")).toBe(selectors === "colocated" || actions === "colocated");
  });

  it.each(["react", "zustand"])("omits the %s runtime when its optional action starter is excluded under a renamed app root", (engine) => {
    const project = generated({ engine, actions: "directory", root: "web/client", excluded: [
      { nodeId: "feature.ui-actions-directory", owner: "orders" },
    ] });
    const output = files(project);
    expect(output["web/client/src/features/orders/ui/state/actions/actions.ts"]).toBeUndefined();
    expect(output["web/client/src/features/orders/ui/hooks/ui-state/use-ui-state.ts"]).toBeUndefined();
    expect(output["web/client/src/features/orders/ui/providers/ui-state/ui-state-provider.tsx"]).toBeUndefined();
  });

  it("typechecks and checks directory actions with selected examples when optional starters are disabled", async () => {
    const reactProject = generated({ engine: "react", actions: "directory", selectors: "directory", starters: false,
      examples: [{ id: "product-filters", owner: "orders" }] });
    const reactFiles = files(reactProject);
    const reactActions = await loadGeneratedModule(reactFiles["client/src/features/orders/ui/state/actions/_product-filters-actions.example.ts"]);
    const reactModel = await loadGeneratedModule(reactFiles["client/src/features/orders/ui/state/store/_product-filters.example.ts"]);
    assert.ok(hasMethods(reactActions, "selectCategory", "editSearchPhrase", "resetProductFilters"));
    assert.ok(hasMethods(reactModel, "productFiltersReducer", "createInitialProductFilters"));
    const selected = reactModel.productFiltersReducer(reactModel.createInitialProductFilters(), reactActions.selectCategory("books"));
    expect(selected).toHaveProperty("categoryId", "books");
    expect(reactModel.productFiltersReducer(selected, reactActions.editSearchPhrase("paper"))).toMatchObject({
      categoryId: "books", searchPhrase: "paper",
    });
    expect(reactModel.productFiltersReducer(selected, reactActions.resetProductFilters())).toEqual({ categoryId: null, searchPhrase: "" });
    materializeAndCheck(reactProject);

    const zustandProject = generated({ engine: "zustand", actions: "directory", selectors: "directory", starters: false,
      examples: [{ id: "order-draft", owner: "orders" }] });
    const zustandFiles = files(zustandProject);
    const zustandActions = await loadGeneratedModule(zustandFiles["client/src/features/orders/ui/state/actions/_order-draft-actions.example.ts"]);
    assert.ok(hasMethods(zustandActions, "createUiStateActions"));
    let current: unknown;
    const operations = zustandActions.createUiStateActions((next: unknown) => { current = next; });
    assert.ok(hasMethods(operations, "editDeliveryInstructions", "reset"));
    operations.editDeliveryInstructions("Leave at reception");
    expect(current).toEqual({ deliveryInstructions: "Leave at reception" });
    operations.reset();
    expect(current).toEqual({ deliveryInstructions: "" });
    materializeAndCheck(zustandProject);
  }, 30_000);
});
