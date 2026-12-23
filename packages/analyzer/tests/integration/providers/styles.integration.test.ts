/*
 * @scenario-id monoatlas-analyzer-providers-styles
 * @targets package:analyzer
 * @scenario accepts the declared global entry and local CSS Module locations
 * @flow Create bounded repository fixtures → run the provider adapter → inspect facts, results, and evidence.
 * @expect The analyzer reports the verified result: accepts the declared global entry and local CSS Module locations
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { checkStyles } from "#src/features/analysis/infrastructure/checks/styles.js";
import { createPortableArchitecture, packageLayerDefaults, portableScopes, resolveRepositoryModel } from "#src/features/architecture/index.js";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";

const roots: string[] = [];
const paths = { source: "src", features: "src/features", packages: null, tests: null };

function put(root: string, relative: string, contents: string) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
  return file;
}

function createRoot({ globalStyles = true, bootstrap }: { globalStyles?: boolean; bootstrap?: string } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-styles-"));
  roots.push(root);
  put(root, "src/app/main.tsx", bootstrap ?? 'import "../shared/ui/styles/globals.css";\n');
  put(root, "src/features/orders/index.ts", 'export { default as OrderCard } from "./ui/components/OrderCard.js";\n');
  put(root, "src/features/billing/index.ts", "export {};\n");
  put(root, "src/features/orders/ui/components/OrderCard.module.css", ".card { color: black; }\n");
  if (globalStyles) put(root, "src/shared/ui/styles/globals.css", ":root { color-scheme: light; }\n");
  return root;
}

function run(root: string, overrides = {}) {
  const observations = new Map<string, { ruleId: string; paths: string[]; coverage: string }>();
  const diagnostics = checkStyles({
    root,
    architecture: { version: 2 },
    paths,
    alias: "@",
    ...overrides,
  }, { onEvidence: (record) => observations.set(record.ruleId, record) });
  return { diagnostics, observations };
}

const violations = (diagnostics: ReturnType<typeof checkStyles>, ruleId: string) => diagnostics.filter((entry) => entry.ruleId === ruleId);

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("native style policy provider", () => {
  it("accepts the declared global entry and local CSS Module locations", () => {
    const root = createRoot();
    put(root, "src/shared/ui/components/Button/Button.module.css", ".button { color: blue; }\n");
    put(root, "src/app/layout/AppLayout.module.css", ".layout { display: grid; }\n");

    expect(run(root).diagnostics).toEqual([]);
  });

  it("STYLE-001 rejects a stylesheet outside a declared style owner", () => {
    const root = createRoot();
    put(root, "src/unowned.css", ".unowned { color: red; }\n");

    expect(violations(run(root).diagnostics, "STYLE-001")).toMatchObject([
      { location: { file: "src/unowned.css" } },
    ]);
  });

  it("observes imports of an ignored stylesheet dependency without checking it as a standalone subject", () => {
    const root = createRoot();
    const dependency = "src/shared/ui/styles/ignored.css";
    put(root, ".gitignore", "ignored.css\n");
    put(root, "src/shared/ui/styles/globals.css", '@import "./ignored.css";\n');
    put(root, dependency, '@import "../../../features/orders/ui/components/OrderCard.module.css";\n');
    put(root, "src/ignored.css", ".unowned { color: red; }\n");
    const { diagnostics, observations } = run(root);
    expect(violations(diagnostics, "STYLE-004")).toMatchObject([{ location: { file: dependency } }]);
    expect(violations(diagnostics, "STYLE-001")).toEqual([]);
    expect(observations.get("STYLE-004")).toMatchObject({ paths: expect.arrayContaining([dependency]) });
    expect(observations.get("STYLE-001")).toMatchObject({ paths: expect.not.arrayContaining([dependency]) });
  });

  it("checks component styles in a portable UI package without activating application global-style rules", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-portable-styles-"));
    roots.push(root);
    const portable = createPortableArchitecture({ ui: true });
    const repository = repositoryModelConfig();
    const off = { portsAndAdapters: false, portsAndAdaptersLayout: null };
    Object.assign(repository.packages.domain.policy, {
      layout: "feature-layered", layers: packageLayerDefaults(true),
      features: { orders: { ...off, portable } },
    });
    repository.packages.domain.capabilities = ["browser"];
    repository.packages.domain.contract = { kind: "browser", distribution: "source", entries: {
      "./styles.css": { source: "src/features/orders/ui/styles.css", capabilities: ["browser"], kind: "asset" },
    } };
    const pkg = resolveRepositoryModel(repository).packages.find((entry) => entry.id === "domain");
    expect(pkg).toBeDefined();
    const scopes = portableScopes({ pkg }).filter((scope) => scope.name === "orders");
    const styleFile = `${scopes[0].layers.ui}/components/Button/Button.css`;
    const moduleFile = `${scopes[0].layers.ui}/components/Button/Button.module.css`;
    const publicStyle = "packages/domain/src/features/orders/ui/styles.css";
    put(root, styleFile, ".button { color: blue; }\n");
    put(root, moduleFile, ".button { color: blue; }\n");
    put(root, publicStyle, ":root { --theme: light; }\n");
    const observations = new Map<string, { paths: string[]; coverage: string }>();
    const diagnostics = checkStyles({ root, portableScopes: scopes }, { onEvidence: (record) => observations.set(record.ruleId, record) });

    expect(violations(diagnostics, "STYLE-002")).toMatchObject([{ location: { file: styleFile } }]);
    expect(violations(diagnostics, "STYLE-002").some(({ location }) => location?.file === moduleFile)).toBe(false);
    expect(violations(diagnostics, "STYLE-001").some(({ location }) => location?.file === publicStyle)).toBe(false);
    expect(violations(diagnostics, "STYLE-005")).toEqual([]);
    expect(violations(diagnostics, "STYLE-006")).toEqual([]);
    expect(observations.get("STYLE-002")).toMatchObject({ coverage: "observed" });
  });

  it("keeps distinct global style entries for two React hosts while checking portable UI styles", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-multi-host-styles-"));
    roots.push(root);
    const portable = createPortableArchitecture({ ui: true });
    const repository = repositoryModelConfig();
    const off = { portsAndAdapters: false, portsAndAdaptersLayout: null };
    Object.assign(repository.packages.domain.policy, {
      layout: "feature-layered", layers: packageLayerDefaults(true),
      features: { orders: { ...off, portable } },
    });
    repository.packages.domain.capabilities = ["browser"];
    repository.packages.domain.contract = { kind: "browser", distribution: "source", entries: {
      "./styles.css": { source: "src/features/orders/ui/styles.css", capabilities: ["browser"], kind: "asset" },
    } };
    const pkg = resolveRepositoryModel(repository).packages.find((entry) => entry.id === "domain");
    const scopes = portableScopes({ pkg }).filter((scope) => scope.name === "orders");
    const portableModule = `${scopes[0].layers.ui}/components/Button/Button.module.css`;
    put(root, portableModule, ".button { color: blue; }\n");

    const host = (name: "web" | "companion", color: "red" | "blue") => {
      const source = `apps/${name}/src`;
      const globalStyles = `${source}/shared/ui/styles/globals.css`;
      const bootstrap = `${source}/app/main.tsx`;
      put(root, bootstrap, 'import "../shared/ui/styles/globals.css";\n');
      put(root, globalStyles, `:root { color: ${color}; }\n`);
      put(root, `${source}/app/layout/extra.tsx`, 'import "../../shared/ui/styles/globals.css";\n');
      const diagnostics = checkStyles({ root, architecture: { version: 2 }, paths: {
        source, features: `${source}/features`, packages: null, tests: null,
      }, portableScopes: scopes });
      expect(violations(diagnostics, "STYLE-005")).toEqual([]);
      expect(violations(diagnostics, "STYLE-006")).toMatchObject([
        { location: { file: `${source}/app/layout/extra.tsx` } },
      ]);
      expect(violations(diagnostics, "STYLE-001").some(({ location }) => location?.file === portableModule)).toBe(false);
      expect(violations(diagnostics, "STYLE-005").some(({ location }) => location?.file?.startsWith("packages/domain/"))).toBe(false);
      expect(violations(diagnostics, "STYLE-006").some(({ location }) => location?.file?.startsWith("packages/domain/"))).toBe(false);
    };

    host("web", "red");
    host("companion", "blue");
  });

  it("STYLE-002 requires CSS Modules for feature, shared and app component styles", () => {
    const root = createRoot();
    put(root, "src/features/orders/ui/components/OrderCard.css", ".card { color: black; }\n");
    put(root, "src/shared/ui/components/Button/Button.css", ".button { color: blue; }\n");
    put(root, "src/app/layout/AppLayout.css", ".layout { display: grid; }\n");

    expect(violations(run(root).diagnostics, "STYLE-002").map(({ location }) => location?.file)).toEqual([
      "src/app/layout/AppLayout.css",
      "src/features/orders/ui/components/OrderCard.css",
      "src/shared/ui/components/Button/Button.css",
    ]);
  });

  it("STYLE-003 allows locally anchored selectors and rejects global selectors and effects", () => {
    const root = createRoot();
    put(root, "src/features/orders/ui/components/OrderCard.module.css", ".card { & .child { color: black; } }\nbody { margin: 0; }\n@font-face { font-family: Example; src: url(example.woff2); }\n");

    expect(violations(run(root).diagnostics, "STYLE-003")).toMatchObject([
      { evidence: { selector: "body" } },
      { evidence: { kind: "font-face" } },
    ]);
  });

  it("STYLE-004 allows same-owner imports and rejects private styles reached through CSS @import and composes", () => {
    const root = createRoot();
    put(root, "src/features/orders/ui/components/OrderBadge.module.css", '@import "./OrderCard.module.css";\n.badge { composes: card from "./OrderCard.module.css"; }\n');
    put(root, "src/features/billing/ui/components/BillingCard.module.css", ' .billing { composes: card from "@/features/orders/ui/components/OrderCard.module.css"; }\n');
    put(root, "src/shared/ui/components/Theme.module.css", '@import "../../../features/orders/ui/components/OrderCard.module.css";\n.theme { color: black; }\n');

    const diagnostics = run(root).diagnostics;
    expect(violations(diagnostics, "STYLE-004").map(({ location }) => location?.file)).toEqual([
      "src/features/billing/ui/components/BillingCard.module.css",
      "src/shared/ui/components/Theme.module.css",
    ]);
    expect(diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "BOUNDARY-007", location: expect.objectContaining({ file: "src/features/billing/ui/components/BillingCard.module.css" }) }),
      expect.objectContaining({ ruleId: "BOUNDARY-019", location: expect.objectContaining({ file: "src/shared/ui/components/Theme.module.css" }) }),
    ]));
  });

  it("STYLE-005 requires a direct runtime import from an application bootstrap", () => {
    const missing = run(createRoot({ bootstrap: "export {};\n" }));
    expect(violations(missing.diagnostics, "STYLE-005")).toMatchObject([
      { location: { file: "src/app/main.tsx" } },
    ]);

    const typeOnly = run(createRoot({ bootstrap: 'import type { Theme } from "../shared/ui/styles/globals.css";\n' }));
    expect(violations(typeOnly.diagnostics, "STYLE-005")).toHaveLength(1);

    const inline = run(createRoot({ bootstrap: 'import "../shared/ui/styles/globals.css?inline";\n' }));
    expect(violations(inline.diagnostics, "STYLE-005")).toHaveLength(1);
    expect(violations(inline.diagnostics, "STYLE-006")).toHaveLength(1);
  });

  it("resolves the application's TypeScript alias for both bootstrap and CSS fragment imports", () => {
    const root = createRoot({ bootstrap: 'import "@admin-panel/src/shared/ui/styles/globals.css";\n' });
    put(root, "tsconfig.json", JSON.stringify({ extends: "./tsconfig.paths.json" }));
    put(root, "tsconfig.paths.json", JSON.stringify({ compilerOptions: {
      baseUrl: ".", paths: { "@admin-panel/*": ["./*"] },
    } }));
    put(root, "src/shared/ui/styles/globals.css", '@import "@admin-panel/src/shared/ui/styles/tokens.css";\n');
    put(root, "src/shared/ui/styles/tokens.css", ":root { --space: 1rem; }\n");
    const overrides = { alias: "@client/src", architecture: { version: 2, decisions: { "global-style-organization": "split" } } };

    expect(run(root, overrides).diagnostics).toEqual([]);

    put(root, "src/app/main.tsx", "export {};\n");
    put(root, "src/app/layout/Layout.tsx", 'import "@admin-panel/src/shared/ui/styles/globals.css";\n');
    const rejected = run(root, overrides).diagnostics;
    expect(violations(rejected, "STYLE-005")).toMatchObject([{ location: { file: "src/app/main.tsx" } }]);
    expect(violations(rejected, "STYLE-006")).toMatchObject([{ location: { file: "src/app/layout/Layout.tsx" } }]);
  });

  it("STYLE-006 limits global imports to the bootstrap and its CSS import chain", () => {
    const root = createRoot();
    put(root, "src/features/orders/ui/components/OrderCard.module.css", '@import "../../../../shared/ui/styles/globals.css";\n.card { color: black; }\n');
    put(root, "src/app/layout/AppLayout.tsx", 'import "../../shared/ui/styles/globals.css";\nexport {};\n');

    expect(violations(run(root).diagnostics, "STYLE-006").map(({ location }) => location?.file)).toEqual([
      "src/app/layout/AppLayout.tsx",
      "src/features/orders/ui/components/OrderCard.module.css",
    ]);
  });

  it("keeps globals.css as the single-file entry and permits its fragments only when split is selected", () => {
    const root = createRoot();
    put(root, "src/shared/ui/styles/globals.css", '@import "./tokens.css";\n:root { color-scheme: light; }\n');
    put(root, "src/shared/ui/styles/tokens.css", ":root { --space: 1rem; }\n");

    expect(violations(run(root).diagnostics, "STYLE-001").map(({ location }) => location?.file)).toContain("src/shared/ui/styles/tokens.css");
    const split = run(root, { architecture: { version: 2, decisions: { "global-style-organization": "split" } } });
    expect(violations(split.diagnostics, "STYLE-001")).toEqual([]);
    expect(violations(split.diagnostics, "STYLE-006")).toEqual([]);
  });

  it("keeps local rules active when the global-styles extension is disabled", () => {
    const root = createRoot({ globalStyles: false, bootstrap: "export {};\n" });
    put(root, "src/features/orders/ui/components/OrderCard.css", ".card { color: black; }\n");
    const result = run(root, { architecture: { version: 2, extensions: { "global-styles": false } } });

    expect(violations(result.diagnostics, "STYLE-002")).toHaveLength(1);
    expect(violations(result.diagnostics, "STYLE-005")).toEqual([]);
    expect(result.observations.get("STYLE-002")).toMatchObject({ coverage: "observed" });
    expect(result.observations.get("STYLE-005")).toMatchObject({ coverage: "unknown" });
    expect(result.observations.get("STYLE-006")).toMatchObject({ coverage: "unknown" });
  });

  it("keeps disabled controls, exceptions and severity independent", () => {
    const root = createRoot();
    put(root, "src/features/orders/ui/components/OrderCard.css", ".card { color: black; }\n");
    const file = "src/features/orders/ui/components/OrderCard.css";

    expect(violations(run(root, { rules: { "STYLE-002": false } }).diagnostics, "STYLE-002")).toEqual([]);
    expect(violations(run(root, { rules: { "STYLE-002": { severity: "warning" } } }).diagnostics, "STYLE-002")).toMatchObject([
      { severity: "warning", location: { file } },
    ]);
    expect(violations(run(root, { rules: { "STYLE-002": { exceptions: [file] } } }).diagnostics, "STYLE-002")).toEqual([]);
  });

  it.each([
    ["STYLE-001", "src/unowned.css"],
    ["STYLE-002", "src/features/orders/ui/components/OrderCard.css"],
    ["STYLE-003", "src/features/orders/ui/components/OrderCard.module.css"],
    ["STYLE-004", "src/shared/ui/components/Theme.module.css"],
    ["STYLE-005", "src/app/main.tsx"],
    ["STYLE-006", "src/features/orders/ui/components/OrderCard.tsx"],
  ])("honors independent disablement and path exceptions for %s", (ruleId, file) => {
    const root = createRoot({ bootstrap: "export {};\n" });
    put(root, "src/unowned.css", ".unowned { color: red; }\n");
    put(root, "src/features/orders/ui/components/OrderCard.css", ".card { color: black; }\n");
    put(root, "src/features/orders/ui/components/OrderCard.module.css", "body { margin: 0; }\n");
    put(root, "src/shared/ui/components/Theme.module.css", '@import "../../../features/orders/ui/components/OrderCard.module.css";\n');
    put(root, "src/features/orders/ui/components/OrderCard.tsx", 'import "@/shared/ui/styles/globals.css";\n');
    const baseline = run(root).diagnostics;
    expect(violations(baseline, ruleId)).toMatchObject([{ location: { file } }]);
    const remaining = baseline.filter((entry) => entry.ruleId !== ruleId);
    expect(run(root, { rules: { [ruleId]: false } }).diagnostics).toEqual(remaining);
    expect(run(root, { rules: { [ruleId]: { exceptions: [file] } } }).diagnostics).toEqual(remaining);
  });

  it("reports unresolved edges as unknown coverage and fails malformed CSS rather than inventing a finding", () => {
    const unresolvedRoot = createRoot();
    put(unresolvedRoot, "src/features/orders/ui/components/OrderCard.module.css", '@import "./missing.module.css";\n.card { color: black; }\n');
    const unresolved = run(unresolvedRoot);
    expect(unresolved.diagnostics).toEqual([]);
    expect(unresolved.observations.get("STYLE-004")).toMatchObject({ ruleId: "STYLE-004", coverage: "unknown" });

    const malformedRoot = createRoot();
    put(malformedRoot, "src/features/orders/ui/components/OrderCard.module.css", ".card { color: black;\n");
    expect(() => run(malformedRoot)).toThrow(/CssSyntaxError|Unclosed block/);
  });
});
