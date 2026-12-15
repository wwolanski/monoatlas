/*
 * @scenario-id monoatlas-analyzer-eslint-rules-architecture-library-boundaries
 * @targets package:analyzer
 * @scenario library boundaries
 * @flow Lint positive and negative source fixtures with the configured rule → inspect diagnostics, controls, and exceptions.
 * @expect The analyzer reports the verified result: library boundaries
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { afterAll, describe, it } from "vitest";

import rule from "#src/features/analysis/infrastructure/eslint/rules/architecture/library-boundaries.js";
import libraryIntegrationCatalog from "#src/features/architecture/domain/library-integration-catalog.json" with { type: "json" };
import { createReferenceArchitecture } from "#src/features/architecture/domain/reference.js";

import { eslintRule } from "../eslint-compat.js";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-tanstack-boundaries-"));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: "latest",
    parser: tseslint.parser,
    sourceType: "module",
  },
});

function settings({ active = ["orders"], source = "src", features = `${source}/features`, packages = null, layers = {}, template = false }: { active?: string[]; source?: string; features?: string; packages?: string | null; layers?: Record<string, string>; template?: boolean } = {}) {
  const architectureFeatures = Object.fromEntries(active.map((name) => [name, {
    extensions: {
      "backend-integration": true,
      "server-cache": true,
    },
    decisions: { "server-cache-library": "tanstack-query" },
  }]));
  for (const name of ["orders", "billing"]) {
    fs.mkdirSync(path.join(root, features, name), { recursive: true });
  }
  fs.mkdirSync(path.join(root, source, "app"), { recursive: true });
  if (packages) fs.mkdirSync(path.join(root, packages, "example"), { recursive: true });
  const paths = { source, features, packages, tests: null };
  const architecture = template
    ? {
        version: 2 as const,
        layers,
        extensions: { "backend-integration": true, "server-cache": true },
        decisions: { "server-cache-library": "tanstack-query" },
        features: {},
      }
    : { version: 2 as const, layers, features: architectureFeatures };
  const featureSettings: Record<string, { active: boolean; value: unknown; nodes: object[] }> = {};
  let repositoryNodes = null;
  const activeFeatures = [];
  for (const featureName of ["billing", "orders"]) {
    const reference = createReferenceArchitecture({ architecture, paths, featureName });
    const decision = reference.decisionRecord.find(({ id }) => id === "server-cache-library");
    const selected = decision?.active === true && decision.value === "tanstack-query";
    featureSettings[featureName] = {
      active: selected,
      value: decision?.value ?? "none",
      nodes: reference.nodes.map(({ nodeId, path: nodePath, role, module, kind, open, allowFiles }) => ({
        nodeId, path: nodePath, role, module: module ?? null, kind, open, allowFiles,
      })),
    };
    if (selected) activeFeatures.push(featureName);
    repositoryNodes ??= reference.nodes.filter(({ owner }) => owner === "repository").map(({ nodeId, path: nodePath, role, module, kind, open, allowFiles }) => ({
      nodeId, path: nodePath, role, module: module ?? null, kind, open, allowFiles,
    }));
  }
  return {
    monoatlas: {
      root,
      resolverCacheKey: `tanstack-test-${source}-${features}-${JSON.stringify(layers)}-${active.join(",")}-${template}`,
      paths,
      architecture,
      libraryIntegrations: [{
        integration: { ...libraryIntegrationCatalog.integrations["tanstack-query"], id: "tanstack-query",
          packages: libraryIntegrationCatalog.integrations["tanstack-query"].packages as Array<{ name: string; featureRoles: string[]; featureModuleRoles: Record<string, string[]> }> },
        activeFeatures,
        features: featureSettings,
        repositoryNodes,
      }],
    },
  };
}

function featureFile(settingsValue: ReturnType<typeof settings>, featureName: string, role: string, fileName = "module.ts") {
  const { monoatlas } = settingsValue;
  const layer = monoatlas.architecture.layers?.[role] ?? role;
  return path.join(root, monoatlas.paths.features, featureName, layer, fileName);
}

function appFile(settingsValue: ReturnType<typeof settings>, fileName = "providers.ts") {
  return path.join(root, settingsValue.monoatlas.paths.source, "app", fileName);
}

function compositeSettings() {
  const config = settings();
  const extra = structuredClone(config.monoatlas.libraryIntegrations[0]);
  extra.integration.id = "fixture-integration";
  extra.integration.packages = [{ ...extra.integration.packages[0], name: "@fixture/library", featureRoles: ["composition"], featureModuleRoles: {} }];
  config.monoatlas.libraryIntegrations.push(extra);
  return config;
}

function sharedPackageSettings() {
  const config = compositeSettings();
  const inactive = config.monoatlas.libraryIntegrations[1];
  inactive.integration.packages[0].name = "@tanstack/react-query";
  inactive.features.orders.active = false;
  inactive.activeFeatures = [];
  return config;
}

ruleTester.run("BOUNDARY-024/025 library-boundaries", eslintRule(rule), {
  valid: [
    {
      name: "does not demand an inactive alternative integration for a shared package",
      code: 'import { useQuery } from "@tanstack/react-query";',
      filename: featureFile(settings(), "orders", "composition"),
      settings: sharedPackageSettings(),
    },
    {
      name: "composes independent integrations without Query-specific rule logic",
      code: 'import { useQuery } from "@tanstack/react-query"; import { parse } from "@fixture/library";',
      filename: featureFile(settings(), "orders", "composition"),
      settings: compositeSettings(),
    },
    {
      name: "allows provider wiring in the application bootstrap entrypoint",
      code: 'import { QueryClientProvider } from "@tanstack/react-query";',
      filename: appFile(settings(), "main.ts"),
      settings: settings(),
    },
    {
      name: "allows React bindings in feature composition",
      code: 'import { useQuery } from "@tanstack/react-query";',
      filename: featureFile(settings(), "orders", "composition"),
      settings: settings(),
    },
    {
      name: "allows query-core in the selected server-cache node",
      code: 'import { QueryClient } from "@tanstack/query-core";',
      filename: path.join(root, "src/features/orders/infrastructure/api/cache/client.ts"),
      settings: settings(),
    },
    {
      name: "allows app provider wiring when an inventoried feature inherits the integration",
      code: 'import { QueryClientProvider } from "@tanstack/react-query";',
      filename: appFile(settings({ active: [], template: true })),
      settings: settings({ active: [], template: true }),
    },
    {
      name: "uses resolved roles with custom source, feature, and layer paths",
      code: 'import { useQuery } from "@tanstack/react-query";',
      filename: featureFile(
        settings({
          source: "client/code",
          features: "client/code/modules",
          layers: { composition: "wiring", infrastructure: "adapters", ui: "ui" },
        }),
        "orders",
        "composition",
      ),
      settings: settings({
        source: "client/code",
        features: "client/code/modules",
        layers: { composition: "wiring", infrastructure: "adapters", ui: "ui" },
      }),
    },
  ],
  invalid: [
    {
      name: "enforces an added integration descriptor in the same checker",
      code: 'import { parse } from "@fixture/library";',
      filename: featureFile(settings(), "orders", "ui"),
      settings: compositeSettings(),
      errors: [{ messageId: "BOUNDARY-025" }],
    },
    {
      name: "requires the feature decision before package imports",
      code: 'import { useQuery } from "@tanstack/react-query";',
      filename: path.join(root, "src/features/billing/composition/module.ts"),
      settings: settings({ active: ["orders"] }),
      errors: [{ messageId: "BOUNDARY-024" }],
    },
    {
      name: "keeps React Query out of feature UI",
      code: 'import { useQuery } from "@tanstack/react-query";',
      filename: path.join(root, "src/features/orders/ui/view.tsx"),
      settings: settings(),
      errors: [{ messageId: "BOUNDARY-025" }],
    },
    {
      name: "does not allow shared utilities to bypass feature ownership",
      code: 'import { QueryClient } from "@tanstack/query-core";',
      filename: path.join(root, "src/shared/lib/query-client.ts"),
      settings: settings(),
      errors: [{ messageId: "BOUNDARY-025" }],
    },
    {
      name: "does not allow repository packages to bypass feature ownership",
      code: 'import { useQuery } from "@tanstack/react-query";',
      filename: path.join(root, "packages/example/index.ts"),
      settings: settings({ packages: "packages" }),
      errors: [{ messageId: "BOUNDARY-025" }],
    },
    {
      name: "limits query-core infrastructure imports to the server-cache module",
      code: 'import { QueryClient } from "@tanstack/query-core";',
      filename: path.join(root, "src/features/orders/infrastructure/api/gateway.ts"),
      settings: settings(),
      errors: [{ messageId: "BOUNDARY-025" }],
    },
    {
      name: "requires an active feature for app provider wiring",
      code: 'import { QueryClientProvider } from "@tanstack/react-query";',
      filename: appFile(settings({ active: [] })),
      settings: settings({ active: [] }),
      errors: [{ messageId: "BOUNDARY-024" }],
    },
    {
      name: "checks literal dynamic imports",
      code: 'const query = import("@tanstack/react-query");',
      filename: path.join(root, "src/features/orders/application/ports/useQuery.ts"),
      settings: settings(),
      errors: [{ messageId: "BOUNDARY-025" }],
    },
    {
      name: "checks package re-exports",
      code: 'export { useQuery } from "@tanstack/react-query/useQuery";',
      filename: path.join(root, "src/features/orders/ui/index.ts"),
      settings: settings(),
      errors: [{ messageId: "BOUNDARY-025" }],
    },
    {
      name: "checks the configured role after a custom layer rename",
      code: 'import { useQuery } from "@tanstack/react-query";',
      filename: featureFile(
        settings({ layers: { composition: "wiring", infrastructure: "adapters", ui: "ui" } }),
        "orders",
        "ui",
      ),
      settings: settings({ layers: { composition: "wiring", infrastructure: "adapters", ui: "ui" } }),
      errors: [{ messageId: "BOUNDARY-025" }],
    },
  ],
});
