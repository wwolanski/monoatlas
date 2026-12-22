/*
 * @scenario-id monoatlas-analyzer-config-create-config
 * @targets package:analyzer
 * @scenario explains the supported ESLint projection when a server application is selected
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: explains the supported ESLint projection when a server application is selected
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";


import passThroughRule from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-pass-through-public-api.js";
import { runWorkspaceClientLint } from "#src/features/analysis/infrastructure/eslint/workspace-client-lint.js";
import { resolveUiPolicies } from "#src/features/architecture/inspection.js";
import { createServerArchitecture, repositoryConfigurationCatalog } from "@monoatlas/analyzer/architecture";
import { resolveRepositoryConfig } from "@monoatlas/analyzer/config";
import { createConfig } from "@monoatlas/analyzer/eslint";

import { explicitFixtureConfig } from "../../../../../tests/support/explicit-fixture-config.js";
import { createFixtureConfig } from "../../support/create-config.js";

describe("config paths", () => {
  it("projects UI lint scopes, nested exclusions, severity, disablement, and path exceptions to the selected owner", () => {
    const config = explicitFixtureConfig({ applicationRoot: "client" });
    const style = {
      moduleExports: null, customProperties: null, behavioralSelectors: true,
      unusedPrivateExports: false, cascadeConflicts: false, inventoryAudit: false,
    };
    const architecture = config.applications.client.architecture;
    if (!architecture || !("decisions" in architecture)) throw new Error("Expected the fixture client architecture to expose decisions.");
    Object.assign(architecture.decisions, {
      "ui-style-integrity": style,
      "ui-presentation-policy": { affects: [{ owner: "application:client", paths: ["src"] }], signals: [{
        source: { kind: "global", name: "matchMedia" }, operation: "call", firstArgument: ["(orientation: landscape)"], allowed: [],
      }] },
      "ui-host-preferences": { affects: [{ owner: "application:client", paths: ["src"] }],
        keys: [{ match: { kind: "exact", value: "host:key" }, allowed: [] }],
        sinks: [{ source: { kind: "web-storage", method: "getItem" }, argument: 0, propertyPath: [] }] },
    });
    config.tooling.rules["STYLE-009"] = {
      enabled: true, severity: "warning", options: {}, exceptions: ["client/src/Except.tsx", "client/src/widgets/**"],
    };
    for (const id of ["BOUNDARY-074", "BOUNDARY-075"]) {
      config.tooling.rules[id] = { enabled: true, severity: "error", options: {}, exceptions: [] };
    }
    const selected = createConfig({ config, applicationId: "client" });
    const behavioral = selected.find((entry) => entry.rules?.["monoatlas-presentation/behavioral-selectors"]);
    expect(behavioral).toMatchObject({
      rules: { "monoatlas-presentation/behavioral-selectors": ["warn", expect.objectContaining({ decision: expect.any(Object), scope: expect.any(Array) })] },
    });
    expect(behavioral?.ignores).toContain("client/src/features/orders/**/*");
    expect(selected).toContainEqual(expect.objectContaining({
      files: ["client/src/Except.tsx"],
      rules: { "monoatlas-presentation/behavioral-selectors": "off" },
    }));
    expect(selected).toContainEqual(expect.objectContaining({
      files: ["client/src/widgets/**"],
      rules: { "monoatlas-presentation/behavioral-selectors": "off" },
    }));
    expect(selected.filter((entry) => entry.plugins?.["monoatlas-presentation"])).toHaveLength(1);
    const linter = new Linter({ cwd: process.cwd() });
    const findings = linter.verify([
      'import styles from "./screen.module.css";',
      'document.querySelector("." + styles.mediaLayout);',
      'window.matchMedia("(orientation: landscape)");',
      'localStorage.getItem("host:key");',
    ].join("\n"), selected, { filename: path.resolve("client/src/Probe.jsx") });
    expect(findings.map(({ ruleId }) => ruleId)).toEqual(expect.arrayContaining([
      "monoatlas-presentation/behavioral-selectors",
      "monoatlas-presentation/host-preference-keys",
      "monoatlas-presentation/raw-signals",
    ]));

    config.applications.client.rules = { "STYLE-009": false };
    const disabled = createConfig({ config, applicationId: "client" })
      .find((entry) => entry.rules?.["monoatlas-presentation/behavioral-selectors"]);
    expect(disabled?.rules?.["monoatlas-presentation/behavioral-selectors"]).toBe("off");
  });

  it("routes STYLE-009 and both presentation boundaries through the real Oxlint worker", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-ui-owner-config-"));
    const config = explicitFixtureConfig({ applicationRoot: "." });
    const architecture = config.applications.client.architecture;
    if (!architecture || !("decisions" in architecture)) throw new Error("Expected the fixture client architecture to expose decisions.");
    Object.assign(architecture.decisions, {
      "ui-style-integrity": { moduleExports: null, customProperties: null, behavioralSelectors: true,
        unusedPrivateExports: false, cascadeConflicts: false, inventoryAudit: false },
      "ui-presentation-policy": { affects: [{ owner: "application:client", paths: ["src"] }], signals: [{
        source: { kind: "global", name: "matchMedia" }, operation: "call", firstArgument: ["(orientation: landscape)"], allowed: [],
      }] },
      "ui-host-preferences": { affects: [{ owner: "application:client", paths: ["src"] }],
        keys: [{ match: { kind: "exact", value: "host:key" }, allowed: [] }],
        sinks: [{ source: { kind: "web-storage", method: "getItem" }, argument: 0, propertyPath: [] }] },
    });
    for (const id of ["STYLE-009", "BOUNDARY-074", "BOUNDARY-075"]) {
      config.tooling.rules[id] = { enabled: true, severity: "error", options: {}, exceptions: [] };
    }
    const source = path.join(root, "src/Probe.jsx");
    fs.mkdirSync(path.dirname(source), { recursive: true });
    fs.writeFileSync(source, [
      'import styles from "./screen.module.css";',
      'document.querySelector("." + styles.mediaLayout);',
      'window.matchMedia("(orientation: landscape)");',
      'localStorage.getItem("host:key");',
    ].join("\n"));
    fs.writeFileSync(path.join(root, "src/screen.module.css"), ".mediaLayout { display: block; }\n");
    try {
      const resolved = resolveRepositoryConfig(config, root);
      const result = runWorkspaceClientLint({ root, files: [source], applicationId: "client", config: resolved,
        uiPolicyApplications: resolveUiPolicies(resolved.model).applications, timeoutMs: 30_000 });
      expect(result.errors).toEqual([]);
      expect(result.diagnostics.map(({ ruleId }) => ruleId)).toEqual(expect.arrayContaining(["STYLE-009", "BOUNDARY-074", "BOUNDARY-075"]));
      expect(result.execution.filter(({ ruleId }) => ["STYLE-009", "BOUNDARY-074", "BOUNDARY-075"].includes(ruleId ?? "")))
        .toEqual(expect.arrayContaining([
          expect.objectContaining({ ruleId: "STYLE-009", status: "completed", executor: expect.objectContaining({ provider: "oxlint", integration: "native" }) }),
          expect.objectContaining({ ruleId: "BOUNDARY-074", status: "completed", executor: expect.objectContaining({ provider: "oxlint", integration: "native" }) }),
          expect.objectContaining({ ruleId: "BOUNDARY-075", status: "completed", executor: expect.objectContaining({ provider: "oxlint", integration: "native" }) }),
        ]));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("explains the supported ESLint projection when a server application is selected", () => {
    const config = explicitFixtureConfig();
    config.workspaces.api = { root: "api", manifest: "api/package.json" };
    Object.assign(config.applications, { api: { workspaceId: "api", profile: { id: "node-server", version: 1 }, units: ["orders"],
      architecture: createServerArchitecture({ units: ["orders"] }), testing: null, scaffolding: null, rules: {} } });
    expect(() => createConfig({ config, applicationId: "api" }))
      .toThrow(/application "api" uses profile "node-server".*matlas check/);
  });
  it("recomputes owner selection and paths instead of trusting reader model arrays", () => {
    const authored = explicitFixtureConfig({ applicationRoot: "client" });
    const resolved = resolveRepositoryConfig(authored, "/repository");
    const forged = structuredClone(resolved);
    Object.assign(forged.model.applications[0], { id: "forged-owner" });
    Object.assign(forged.model.applications[0].paths, { source: "attacker/src" });

    const config = createConfig({ config: forged, applicationId: "client" });
    const configuredFiles = config.flatMap((entry) => entry.files ?? []);
    expect(configuredFiles.some((pattern) => pattern.includes("attacker/src"))).toBe(false);
    expect(configuredFiles.some((pattern) => typeof pattern === "string" && pattern.startsWith("client/src/"))).toBe(true);
    expect(() => createConfig({ config: forged, applicationId: "forged-owner" }))
      .toThrow('Unknown ESLint applicationId "forged-owner".');
  });

  it("shares observations across merged settings for one config and isolates a later config", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-eslint-context-"));
    const featureRoot = path.join(root, "src/features/demo");
    fs.mkdirSync(featureRoot, { recursive: true });
    fs.writeFileSync(path.join(featureRoot, "index.ts"), 'export { value } from "./forward.js";\n');
    fs.writeFileSync(path.join(featureRoot, "forward.ts"), 'export { value } from "./value.js";\n');
    fs.writeFileSync(path.join(featureRoot, "value.ts"), "export const value = 1;\n");
    try {
      const authored = { root, paths: { source: "src", features: "src/features" } };
      const lintConfig = () => [
        ...createFixtureConfig({ config: authored })
          .filter((entry) => entry.settings?.monoatlas)
          .map(({ files, settings }) => ({ files, settings })),
        {
          files: ["**/*.ts"],
          languageOptions: { parser: tseslint.parser },
          plugins: { probe: { rules: { "pass-through": passThroughRule } } },
          rules: { "probe/pass-through": "error" },
        },
      ];
      const linter = new Linter({ cwd: root });
      const lint = (config: ReturnType<typeof lintConfig>) => linter.verify(fs.readFileSync(path.join(featureRoot, "index.ts"), "utf8"), config as Linter.Config[], {
        filename: path.join(featureRoot, "index.ts"),
      });
      const firstConfig = lintConfig();
      expect(lint(firstConfig)).toMatchObject([{ messageId: "passThrough" }]);
      fs.writeFileSync(path.join(featureRoot, "forward.ts"), "export const value = 1;\n");
      expect(lint(lintConfig())).toEqual([]);
      // Creating another config must not reset the observations of an active config.
      expect(lint(firstConfig)).toMatchObject([{ messageId: "passThrough" }]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("supports a root source and omits patterns for disabled optional scopes", () => {
    const config = createFixtureConfig({
      config: {
        applicationRoot: ".",
        paths: { packages: null, tsconfig: "tsconfig.json" },
        typescript: {
          manifest: ["src/features/**/*.ts"],
          defaultProjectFiles: [],
        },
      },
      root: "/repo",
    });
    const filePatterns = config.flatMap((entry) =>
      Array.isArray(entry?.files) ? entry.files : [],
    );

    expect(filePatterns).not.toContain(null);
    expect(filePatterns).toContain("src/**/*.{cjs,cts,js,jsx,mjs,mts,ts,tsx}");
    expect(filePatterns).toContain("src/features/*/index.ts");
    expect(filePatterns).not.toContain("packages/**/*.{js,jsx,ts,tsx}");
    expect(filePatterns).not.toContain("test/**/*.{ts,tsx}");
  });

  it("applies package rules to package sources and accepts path-specific exceptions", () => {
    const authored = createAuthoredPackageConfig();
    const config = createFixtureConfig({
      config: authored,
      packageId: "legacy",
      root: "/repo",
    });
    const packageRules = config.find((entry) => entry.rules?.["local/no-private-package-imports"]);
    expect(packageRules!.files).toContain("packages/legacy/**/*.{cjs,cts,js,jsx,mjs,mts,ts,tsx}");
    expect(packageRules!.rules).toMatchObject({
      "local/no-private-package-imports": "error",
      "local/allowed-package-dependencies": "error",
      "local/boundary-001": "error",
      "local/boundary-002": "error",
      "local/boundary-003": "error",
      "local/boundary-004": "error",
      "local/boundary-005": "error",
      "local/boundary-006": "error",
      "local/boundary-009": "error",
      "local/boundary-013": "error",
    });
    expect(config).toContainEqual({
      files: ["packages/legacy/**"],
      rules: { "local/no-private-package-imports": "off" },
    });
  });

  it("orders Node package imports as internal imports without changing client groups", () => {
    const repositoryRoot = process.cwd();
    const packagePath = "packages/analyzer";
    const authored = createAuthoredPackageConfig();
    authored.workspaces.legacy = { root: packagePath, manifest: `${packagePath}/package.json` };
    const packageConfig = createFixtureConfig({
      config: authored,
      packageId: "legacy",
      root: repositoryRoot,
      packageRuntime: [{ files: [`${packagePath}/src/main.js`], capabilities: ["node"] }],
    });
    const packageLinter = new Linter({ cwd: repositoryRoot });
    const filename = path.resolve(repositoryRoot, packagePath, "src/main.js");
    const correctlyGrouped = [
      'import path from "node:path";',
      '',
      'import external from "external-package";',
      '',
      'import internal from "#src/internal.js";',
      '',
      'import relative from "./relative.js";',
    ].join("\n");

    expect(packageLinter.verify(correctlyGrouped, packageConfig, { filename })
      .filter(({ ruleId }) => ruleId === "import-x/order")).toEqual([]);

    const missingGroupLine = correctlyGrouped.replace(
      'import external from "external-package";\n\nimport internal',
      'import external from "external-package";\nimport internal',
    );
    expect(packageLinter.verify(missingGroupLine, packageConfig, { filename })
      .filter(({ ruleId }) => ruleId === "import-x/order")).toHaveLength(1);

    const clientConfig = createFixtureConfig({ config: explicitFixtureConfig(), root: repositoryRoot });
    const clientOrderConfig = clientConfig.find((entry) => entry.rules?.["import-x/order"]);
    expect((clientOrderConfig!.rules!["import-x/order"] as [string, { pathGroups: unknown[] }])[1].pathGroups)
      .not.toContainEqual({ pattern: "#**", group: "internal", position: "after" });
  });

  it("scopes IMPORT-002 to paths.source and uses the configured alias", () => {
    const config = createFixtureConfig({
      config: {
        alias: "~app",
      },
    });
    const importPolicy = config.find(
      (entry) => entry.rules?.["internal-import-alias/no-relative-imports"],
    );

    expect(importPolicy).toMatchObject({
      files: ["src/**/*.{cjs,cts,js,jsx,mjs,mts,ts,tsx}"],
      rules: {
        "internal-import-alias/no-relative-imports": [
          "error",
          { canonicalAlias: "~app", relativePolicy: "forbid-all" },
        ],
      },
    });
  });

  it("allows IMPORT-002 to override files and canonical alias", () => {
    const config = createFixtureConfig({
      config: {
        rules: {
          "IMPORT-002": {
            options: {
              canonicalAlias: "#src/",
              files: [
                "apps/web/src/**/*.{js,jsx,ts,tsx}",
                "packages/ui/src/**/*.ts",
              ],
            },
          },
        },
      },
    });
    const importPolicy = config.find(
      (entry) => entry.rules?.["internal-import-alias/no-relative-imports"],
    );

    expect(importPolicy!.files).toEqual([
      "apps/web/src/**/*.{js,jsx,ts,tsx}",
      "packages/ui/src/**/*.ts",
    ]);
    expect((importPolicy!.rules!["internal-import-alias/no-relative-imports"] as [string, unknown])[1]).toEqual(
      { canonicalAlias: "#src", relativePolicy: "forbid-all" },
    );
  });

  it("rejects invalid IMPORT-002 options", () => {
    for (const options of [
      { unknown: true },
      { canonicalAlias: "../src" },
      { canonicalAlias: "/src" },
      { files: [] },
      { files: ["../outside/**/*.ts"] },
      { files: ["!src/generated/**"] },
    ]) {
      expect(() =>
        createFixtureConfig({ config: { rules: { "IMPORT-002": { options } } } }),
      ).toThrow(/IMPORT-002/);
    }
  });

  it("uses the configured MonoAtlas project instead of nearest-tsconfig discovery", () => {
    const root = "/repo";
    const config = createFixtureConfig({
      config: {
        root,
        paths: { tsconfig: ".monoatlas/tsconfig.json" },
        typescript: {
          manifest: ["src/**/*.ts"],
          defaultProjectFiles: [],
        },
      },
    });
    const typedConfig = config.find(
      (entry) => (entry?.languageOptions?.parserOptions as { project?: unknown })?.project,
    );

    expect((typedConfig!.languageOptions!.parserOptions as { project?: string; projectService?: unknown }).project).toBe(
      path.resolve(root, ".monoatlas/tsconfig.json"),
    );
    expect((typedConfig!.languageOptions!.parserOptions as { project?: string; projectService?: unknown }).projectService).toBeUndefined();
  });

  it("passes every detected TypeScript project to typed ESLint", () => {
    const root = "/repo";
    const config = createFixtureConfig({
      config: {
        root,
        paths: { source: "client/src", tsconfig: "client/tsconfig.json" },
        typescript: {
          manifest: ["client/**/*.ts"],
          lintProject: ".monoatlas/tsconfig.eslint.json",
          projects: [
            "client/tsconfig.json",
            "client/tsconfig.e2e.json",
            "client/tsconfig.scripts.json",
          ],
        },
      },
    });
    const typedConfig = config.find(
      (entry) => (entry?.languageOptions?.parserOptions as { project?: unknown })?.project,
    );

    expect((typedConfig!.languageOptions!.parserOptions as { project?: string; projectService?: unknown }).project).toBe(
      path.resolve(root, ".monoatlas/tsconfig.eslint.json"),
    );
  });
});

function createAuthoredPackageConfig() {
  const config = explicitFixtureConfig({ applicationRoot: "." });
  config.workspaces.legacy = { root: "packages/legacy", manifest: "packages/legacy/package.json" };
  config.packages.legacy = {
    workspaceId: "legacy",
    name: "@fixture/legacy",
    capabilities: ["node"],
    policy: {
      enabled: true,
      layout: "layered",
      layers: structuredClone((repositoryConfigurationCatalog.packageLayers as Record<"domain" | "application" | "infrastructure" | "composition" | "ui", string>)),
      sourceEntrypoints: [],
      allowedDependencies: null,
      enforcePublicImports: true,
    },
  };
  config.tooling.rules["BOUNDARY-017"] = {
    enabled: true,
    severity: null,
    options: {},
    exceptions: ["packages/legacy/**"],
  };
  return config;
}
