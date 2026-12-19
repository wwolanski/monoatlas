/*
 * @scenario-id monoatlas-web-policy
 * @targets application:web, package:analyzer
 * @scenario allows route composition and imports within the same feature
 * @flow Load the web workspace policy → run the installed analyzer ESLint configuration → inspect the resulting diagnostics.
 * @expect The repository produces this verified result: allows route composition and imports within the same feature
 */

import { loadWorkspaceCustomization } from "@monoatlas/analyzer/workspace";
import { createConfig } from "@monoatlas/analyzer/eslint";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

import { loadConfig } from "@monoatlas/analyzer/config";
import { createReferenceArchitecture } from "@monoatlas/analyzer/architecture";
import { lintMessageRegistry } from "@monoatlas/analyzer/registry";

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

describe("MonoAtlas web policy dogfooding", () => {
  it("allows route composition and imports within the same feature", { timeout: 60_000 }, async () => {
    const appMessages = await lintWeb(
      "apps/web/src/app/routes/project-page.tsx",
      'import "@web/features/seed-design/index.js";\nimport "@web/features/architecture-explorer/index.js";\n',
    );
    const featureMessages = await lintWeb(
      "apps/web/src/features/seed-design/ui/components/configuration/configuration-panel.tsx",
      'import { selectConfiguration } from "@web/features/seed-design/application/state/selectors/seed-design-selectors.js";\nexport { selectConfiguration };\n',
    );

    expect(appMessages.filter(({ ruleId }) => ruleId === "local/public-entrypoint-only")).toHaveLength(0);
    expect(featureMessages.filter(({ ruleId }) => ruleId === "local/no-self-public-entrypoint-import")).toHaveLength(0);
  });

  it("enforces product feature composition and entrypoint rules in the configured web app", async () => {
    const composedRoute = await lintWeb(
      "apps/web/src/app/routes/project-page.tsx",
      'import "@web/features/seed-design/index.js";\n',
    );
    const featureToApplication = await lintWeb(
      "apps/web/src/features/architecture-explorer/ui/model/tree-animation.ts",
      'import "@web/app/routes/project-page.js";\n',
    );
    const deepFeatureImport = await lintWeb(
      "apps/web/src/app/routes/project-page.tsx",
      'import "@web/features/seed-design/application/state/store/seed-design-store.js";\n',
    );
    const ownPublicEntrypoint = await lintWeb(
      "apps/web/src/features/architecture-explorer/ui/model/tree-animation.ts",
      'import "@web/features/architecture-explorer/index.js";\n',
    );
    const ownInternalModule = await lintWeb(
      "apps/web/src/features/architecture-explorer/ui/model/tree-animation.ts",
      'import styles from "@web/features/architecture-explorer/ui/components/styles.js";\n',
    );

    expect(featureToApplication).toContainEqual(expect.objectContaining({
      ruleId: "monoatlas-boundaries/dependencies",
      message: expect.stringContaining("BOUNDARY-021: Feature modules must not depend on application composition."),
    }));
    expectControl(deepFeatureImport, "local/public-entrypoint-only", "BOUNDARY-007", "Cross-module deep import is forbidden.");
    expectControl(ownPublicEntrypoint, "local/no-self-public-entrypoint-import", "BOUNDARY-016", "Module code must not import through its own public entrypoint.");
    for (const messages of [composedRoute, ownInternalModule]) {
      expect(messages.filter(({ message }) => /^BOUNDARY-(?:007|016|021):/.test(message))).toEqual([]);
    }
  });

  it("allows a feature to use another feature's public index and rejects its private files", async () => {
    const publicImport = await lintWeb(
      "apps/web/src/features/architecture-explorer/composition/architecture-explorer.tsx",
      'import { SeedDesignFeature } from "@web/features/seed-design/index.js";\nvoid SeedDesignFeature;\n',
    );
    const deepImport = await lintWeb(
      "apps/web/src/features/architecture-explorer/composition/architecture-explorer.tsx",
      'import { createSeedDesignStore } from "@web/features/seed-design/application/state/store/seed-design-store.js";\nvoid createSeedDesignStore;\n',
    );

    expect(publicImport).toEqual([]);
    expectControl(deepImport, "local/public-entrypoint-only", "BOUNDARY-007", "Cross-module deep import is forbidden.");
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
    expect(featureReference("test-system").nodes.some((node) => node.statePolicy)).toBe(false);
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
    // Keep this deliberately misplaced path virtual so concurrent checks never see a production file.
    const filePath = path.join(repositoryRoot, file);
    const config = await eslint.calculateConfigForFile(filePath);
    const placement = new ESLint({
      cwd: repositoryRoot,
      overrideConfigFile: true,
      overrideConfig: [{
        files: [file],
        languageOptions: { parser: config.languageOptions.parser },
        plugins: { local: config.plugins.local },
        settings: config.settings,
        rules: { "local/ui-model-placement": config.rules["local/ui-model-placement"] },
      }],
    });
    const [{ messages }] = await placement.lintText("export const animation = (value: number) => value;\n", { filePath });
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
