import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import ts from "typescript";

import { createSeedDesign, createSeedProject } from "@/public/architecture.js";

function generated({ engine = "react", actions = "colocated", selectors = "colocated", excluded = [], root = "client", examples = [], starters = true } = {}) {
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

const files = (project) => Object.fromEntries(project.entries.filter((entry) => entry.kind === "file")
  .map((entry) => [entry.path, entry.content]));

async function loadGeneratedModule(source) {
  const javascript = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(javascript).toString("base64")}`);
}

function materializeAndCheck(project) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-ui-state-actions-"));
  try {
    for (const entry of project.entries) {
      const filename = path.join(root, entry.path);
      if (entry.kind === "directory") fs.mkdirSync(filename, { recursive: true });
      else if (entry.kind === "file") {
        fs.mkdirSync(path.dirname(filename), { recursive: true });
        fs.writeFileSync(filename, entry.content);
      }
    }
    fs.symlinkSync(path.resolve("node_modules"), path.join(root, "node_modules"), "junction");
    const cli = path.resolve("packages/cli/bin/repoatlas.js");
    const result = spawnSync(process.execPath, [cli, "check", "--format", "json"], {
      cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024,
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    const report = JSON.parse(result.stdout);
    expect(report.status).toBe("partial");
    expect(report.errors).toEqual([]);
    expect(report.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    expect(report.diagnostics.filter((diagnostic) => diagnostic.ruleId === "DEPS-002").map((diagnostic) =>
      diagnostic.evidence.item.name)).toEqual(project.design.selection.starters === false ? ["@testing-library/user-event"] : []);
    expect(report.unknown).toEqual([]);
    expect(report.execution.records.filter((record) => ["failed", "unknown"].includes(record.status))).toEqual([]);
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
    if (actions === "directory") {
      expect(output[actionPath]).toContain(engine === "react" ? "export function editDraft" : "export function createUiStateActions");
      expect(model).not.toContain(engine === "react" ? "export function editDraft" : "actions: {");
      if (engine === "react") {
        expect(output["client/src/features/orders/ui/hooks/ui-state/use-ui-state.ts"]).toContain("@/features/orders/ui/state/actions/actions.js");
      } else {
        expect(model).toContain("createUiStateActions(set)");
        expect(model).toContain("@/features/orders/ui/state/actions/actions.js");
      }
    } else {
      expect(output[actionPath]).toBeUndefined();
      expect(model).toContain(engine === "react" ? "export function editDraft" : "actions: {");
    }
  });

  it.each(["colocated", "directory"].flatMap((selectors) => ["colocated", "directory"].map((actions) => ({ selectors, actions }))))(
    "keeps selector layout independent from action layout ($selectors selectors, $actions actions)", ({ selectors, actions }) => {
    const output = files(generated({ engine: "react", selectors, actions }));
    expect(output["client/src/features/orders/ui/hooks/ui-state/use-ui-state.ts"])
      .toContain(selectors === "directory" ? "state/selectors/selectors.js" : "state/store/state.js");
    expect(output["client/src/features/orders/ui/hooks/ui-state/use-ui-state.ts"])
      .toContain(actions === "directory" ? "state/actions/actions.js" : "state/store/state.js");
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
    const selected = reactModel.productFiltersReducer(reactModel.createInitialProductFilters(), reactActions.selectCategory("books"));
    expect(selected.categoryId).toBe("books");
    expect(reactModel.productFiltersReducer(selected, reactActions.editSearchPhrase("paper"))).toMatchObject({
      categoryId: "books", searchPhrase: "paper",
    });
    expect(reactModel.productFiltersReducer(selected, reactActions.resetProductFilters())).toEqual({ categoryId: null, searchPhrase: "" });
    materializeAndCheck(reactProject);

    const zustandProject = generated({ engine: "zustand", actions: "directory", selectors: "directory", starters: false,
      examples: [{ id: "order-draft", owner: "orders" }] });
    const zustandFiles = files(zustandProject);
    const zustandActions = await loadGeneratedModule(zustandFiles["client/src/features/orders/ui/state/actions/_order-draft-actions.example.ts"]);
    let current;
    const operations = zustandActions.createUiStateActions((next) => { current = next; });
    operations.editDeliveryInstructions("Leave at reception");
    expect(current).toEqual({ deliveryInstructions: "Leave at reception" });
    operations.reset();
    expect(current).toEqual({ deliveryInstructions: "" });
    materializeAndCheck(zustandProject);
  }, 30_000);
});
