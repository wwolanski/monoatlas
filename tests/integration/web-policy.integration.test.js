/*
 * @scenario-id repoatlas-web-policy
 * @targets application:web, package:analyzer
 * @scenario allows route composition and imports within the same feature
 * @flow Load the web workspace policy → run the installed analyzer ESLint configuration → inspect the resulting diagnostics.
 * @expect The repository produces this verified result: allows route composition and imports within the same feature
 */

import fs from "node:fs";
import { loadWorkspaceCustomization } from "@repoatlas/analyzer/workspace";
import { createConfig } from "@repoatlas/analyzer/eslint";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

import { loadConfig } from "@repoatlas/analyzer/config";
import { createReferenceArchitecture } from "@repoatlas/analyzer/architecture";
import { lintMessageRegistry } from "@repoatlas/analyzer/registry";

const repositoryRoot = fileURLToPath(new URL("../..", import.meta.url));
const repositoryConfig = loadConfig(repositoryRoot);
const { extension } = await loadWorkspaceCustomization(repositoryRoot);
const eslint = new ESLint({
  cwd: repositoryRoot,
  overrideConfigFile: true,
  overrideConfig: createConfig({ config: repositoryConfig, applicationId: "web", extension }),
});

async function lintWeb(file, source) {
  const [result] = await eslint.lintText(source, {
    filePath: path.join(repositoryRoot, file),
  });
  return result.messages;
}

function registeredRuleId(executorRule) {
  const definition = Object.values(lintMessageRegistry).flatMap(Object.values)
    .find(({ executors = [] }) => executors.some(({ rule }) => rule === executorRule));
  return definition?.code;
}

function expectControl(messages, executorRule, code, message) {
  expect(registeredRuleId(executorRule)).toBe(code);
  expect(messages).toContainEqual(expect.objectContaining({
    ruleId: executorRule,
    message: expect.stringContaining(message),
  }));
}

function featureReference(name) {
  return createReferenceArchitecture({
    architecture: repositoryConfig.applications.web.architecture,
    paths: repositoryConfig.tooling.paths,
    featureName: name,
  });
}

describe("RepoAtlas web policy dogfooding", () => {
  it("allows route composition and imports within the same feature", async () => {
    const appMessages = await lintWeb(
      "apps/web/src/app/routes/structure-page.tsx",
      'import "@web/features/seed-design/index.js";\nimport "@web/features/architecture-explorer/index.js";\n',
    );
    const featureMessages = await lintWeb(
      "apps/web/src/features/seed-design/ui/components/seed-design-panel.tsx",
      'import { selectConfiguration } from "@web/features/seed-design/application/state/selectors/seed-design-selectors.js";\nexport { selectConfiguration };\n',
    );

    expect(appMessages.filter(({ ruleId }) => ruleId === "repoatlas-custom/web-feature-isolation")).toHaveLength(0);
    expect(featureMessages.filter(({ ruleId }) => ruleId === "repoatlas-custom/web-feature-isolation")).toHaveLength(0);
  });

  it("rejects cross-feature alias, relative, dynamic, require, type-only, and re-export dependencies", async () => {
    const cases = [
      ["apps/web/src/features/architecture-explorer/ui/model/tree-animation.ts", 'import "@web/features/seed-design/index.js";'],
      ["apps/web/src/features/architecture-explorer/ui/model/tree-animation.ts", 'import "../../../seed-design/index.js";'],
      ["apps/web/src/features/architecture-explorer/ui/model/tree-animation.ts", 'const feature = import("@web/features/seed-design/index.js");'],
      ["apps/web/src/features/architecture-explorer/ui/model/tree-animation.ts", 'const feature = require("@web/features/seed-design/index.js");'],
      ["apps/web/src/features/architecture-explorer/ui/model/tree-animation.ts", 'import type { SeedDesignState } from "@web/features/seed-design/application/state/store/seed-design-store.types.js";'],
      ["apps/web/src/features/architecture-explorer/ui/model/tree-animation.ts", 'export { createSeedDesignStore } from "../../../seed-design/application/state/store/seed-design-store.js";'],
    ];

    for (const [file, source] of cases) {
      const messages = await lintWeb(file, source);
      expect(messages.filter(({ ruleId }) => ruleId === "repoatlas-custom/web-feature-isolation")).toEqual([
        expect.objectContaining({
          message: expect.stringContaining("WEB-001: feature \"architecture-explorer\" depends on feature \"seed-design\" directly"),
        }),
      ]);
    }
  });

  it("ignores non-literal dynamic import references", async () => {
    const messages = await lintWeb(
      "apps/web/src/features/architecture-explorer/ui/model/tree-animation.ts",
      "const featurePath = getFeaturePath();\nconst feature = import(featurePath);\n",
    );

    expect(messages.filter(({ ruleId }) => ruleId === "repoatlas-custom/web-feature-isolation")).toHaveLength(0);
  });

  it("resolves the configured state owners and policies", () => {
    const seedDesign = featureReference("seed-design");
    const applicationStore = seedDesign.nodes.find((node) =>
      node.stateRole === "store" && node.module === "client-state");
    expect(applicationStore?.statePolicy).toMatchObject({
      module: "client-state",
      responsibility: "store",
      engine: "zustand",
      writes: "actions",
      subscriptions: "atomic",
      status: "runtime",
    });
    expect(seedDesign.nodes.some((node) =>
      node.module === "client-state" && node.stateRole === "selector" && node.statePolicy))
      .toBe(true);

    const architectureExplorer = featureReference("architecture-explorer");
    expect(architectureExplorer.nodes.some((node) =>
      node.module === "ui-state" && node.stateRole === "store" &&
      node.statePolicy?.engine === "react" && node.statePolicy.status === "runtime"))
      .toBe(true);
    expect(architectureExplorer.nodes.some((node) =>
      node.module === "ui-state" && node.stateRole === "selector" && node.statePolicy))
      .toBe(true);
    expect(featureReference("registry").nodes.some((node) => node.statePolicy)).toBe(false);
  });

  it("rejects React state lifecycle imports in the Zustand application store with STATE-001", async () => {
    const messages = await lintWeb(
      "apps/web/src/features/seed-design/application/state/store/seed-design-store.ts",
      'import { useState } from "react";\nexport const initialState = useState(0);\n',
    );

    expectControl(messages, "local/state-001", "STATE-001", "uses the \"zustand\" state contract");
  });

  it("rejects mutation in a separated application selector with PURITY-002", async () => {
    const messages = await lintWeb(
      "apps/web/src/features/seed-design/application/state/selectors/seed-design-selectors.ts",
      "export const selectSortedItems = (state: { items: string[] }) => state.items.sort();\n",
    );

    expectControl(messages, "local/selector-input-mutation", "PURITY-002", "must not mutate their input");
  });

  it("rejects a UI component that imports the Zustand store directly with STATE-007 and STATE-009", async () => {
    const messages = await lintWeb(
      "apps/web/src/features/seed-design/ui/components/configuration/configuration-panel.tsx",
      'import { createSeedDesignStore } from "@web/features/seed-design/application/state/store/seed-design-store.js";\nconst store = createSeedDesignStore();\nstore.setState({});\n',
    );

    expectControl(messages, "local/state-007", "STATE-007", "imports the \"client-state\" state implementation directly");
    expectControl(messages, "local/state-009", "STATE-009", "exposes writes through named actions");
  });

  it("rejects a custom UI hook outside the selected hooks directory with PLACEMENT-001", async () => {
    const messages = await lintWeb(
      "apps/web/src/features/architecture-explorer/ui/model/tree-animation.ts",
      "export function useSelection() { return null; }\n",
    );

    expectControl(messages, "local/ui-hook-placement", "PLACEMENT-001", "outside the feature's ui/hooks directory");
  });

  it("rejects a conventional presentation model placed in the hooks directory with PLACEMENT-002", async () => {
    const file = "apps/web/src/features/architecture-explorer/ui/hooks/tree-animation.model.ts";
    const absolute = path.join(repositoryRoot, file);
    fs.writeFileSync(absolute, "export const animation = (value: number) => value;\n");
    let messages;
    try {
      messages = await lintWeb(file, fs.readFileSync(absolute, "utf8"));
    } finally {
      fs.rmSync(absolute, { force: true });
    }

    expectControl(messages, "local/ui-model-placement", "PLACEMENT-002", "Place model code in");
  });

  it("keeps stateful presentation hooks in their selected responsibility with STATE-011", async () => {
    const messages = await lintWeb(
      "apps/web/src/features/seed-design/ui/components/configuration/configuration-panel.tsx",
      'import { useState } from "react"; export function useInput() { return useState(0); }',
    );
    expectControl(messages, "local/state-011", "STATE-011", "recognized component");
  });

  it("rejects React runtime values in presentation models with BOUNDARY-033", async () => {
    const messages = await lintWeb(
      "apps/web/src/features/architecture-explorer/ui/model/tree-animation.ts",
      'import { useMemo } from "react"; export const format = useMemo;',
    );
    expectControl(messages, "local/ui-model-runtime-boundary", "BOUNDARY-033", "presentation transformation depends on React, state runtime");
  });
});
