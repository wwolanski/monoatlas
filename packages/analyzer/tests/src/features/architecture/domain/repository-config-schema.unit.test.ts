import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Ajv } from "ajv";
import { afterEach, describe, expect, it } from "vitest";

import { seedConfigurationOnDisk } from "#tests/support/seed-json.js";
import { authoredRepositoryConfigV4Schema, authorRepositoryConfiguration, materializeRepositoryConfig, repositoryConfigSchema, type RepositoryModelConfig } from "@monoatlas/analyzer/architecture";
import { resolveRepositoryConfig } from "@monoatlas/analyzer/config";
import { seedWorkspace } from "@monoatlas/analyzer/workspace";

import { explicitFixtureConfig } from "../../../../../../../tests/support/explicit-fixture-config.js";

type Tooling = ReturnType<typeof explicitFixtureConfig>["tooling"];
function materializeFixtureRepositoryConfig(input: Record<string, unknown> = {}) {
  return materializeRepositoryConfig(input) as Record<string, unknown> & RepositoryModelConfig & { tooling: Tooling };
}
function authorFixtureRepositoryConfiguration(config: RepositoryModelConfig) {
  return authorRepositoryConfiguration(config) as ReturnType<typeof authorRepositoryConfiguration> & { tooling: Tooling };
}
const validate = new Ajv({ allErrors: true, strict: false }).compile(repositoryConfigSchema);
const roots: string[] = [];
const valid = (value: unknown) => validate(value);
const app = (root: string, units = ["orders"]) => ({
  workspaceId: root === "." ? "root" : root.replaceAll("/", "-"),
  profile: { id: "react-client", version: 1 } as const,
  units,
  architecture: explicitFixtureConfig({ applicationRoot: root }, { featureNames: units }).applications.client.architecture,
  testing: null,
  scaffolding: null,
  rules: {},
});

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("repository configuration JSON schema", () => {
  it("publishes one versioned owner shape for one or many applications", () => {
    const one = explicitFixtureConfig({ applicationRoot: "client" }, { featureNames: ["orders"] });
    expect(valid(one)).toBe(false);
    expect(valid(authorFixtureRepositoryConfiguration(one)), JSON.stringify(validate.errors)).toBe(true);
    expect(one).not.toHaveProperty("configVersion");

    const many = structuredClone(one);
    many.workspaces.admin = { root: "apps/admin", manifest: "apps/admin/package.json" };
    many.applications.admin = app("apps/admin");
    expect(valid(authorFixtureRepositoryConfiguration(many)), JSON.stringify(validate.errors)).toBe(true);

    for (const configVersion of [1, 2]) {
      expect(valid({ ...one, configVersion })).toBe(false);
      expect(() => resolveRepositoryConfig({ ...one, configVersion }, "/repository")).toThrow(".monoatlas/config.yaml: incomplete or invalid explicit configuration:");
    }
  });

  it("rejects the former flat architecture, paths, and rules document at the public reader", () => {
    const legacy = {
      configVersion: 1,
      applications: null,
      architecture: { profile: "feature-layered", version: 2, features: {} },
      paths: { source: "src", features: "src/features", packages: null, tests: null, tsconfig: "tsconfig.json" },
      rules: {},
    };
    expect(valid(legacy)).toBe(false);
    expect(() => resolveRepositoryConfig(legacy, "/repository")).toThrow(".monoatlas/config.yaml: incomplete or invalid explicit configuration:");
  });

  it("accepts configuration documents emitted by seed materialization", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-schema-seed-"));
    roots.push(root);
    const seed = seedWorkspace(root, { featureName: "orders", applications: { client: { kind: "react-client", root: "client" } } });
    expect(seed.files).toContain(".monoatlas/config.yaml");
    const parsed: unknown = seedConfigurationOnDisk(root);
    const validateV4 = new Ajv({ strict: false }).compile(authoredRepositoryConfigV4Schema);
    expect(validateV4(parsed), JSON.stringify(validateV4.errors)).toBe(true);
    expect(parsed).toHaveProperty("architectureVersion", 4);
    expect(parsed).not.toHaveProperty("configVersion");
    expect(parsed).toHaveProperty("tooling.respectGitignore", true);
  });

  it("uses true for omitted legacy declarations and preserves an explicit false", () => {
    const authored = authorFixtureRepositoryConfiguration(materializeFixtureRepositoryConfig());
    const legacy = structuredClone(authored);
    Reflect.deleteProperty(legacy.tooling, "respectGitignore");
    expect(valid(legacy), JSON.stringify(validate.errors)).toBe(true);
    expect(legacy.tooling).not.toHaveProperty("respectGitignore");
    expect(materializeRepositoryConfig({ tooling: legacy.tooling }).tooling).toHaveProperty("respectGitignore", true);

    const disabled = structuredClone(legacy);
    Object.assign(disabled.tooling, { respectGitignore: false });
    expect(valid(disabled), JSON.stringify(validate.errors)).toBe(true);
    expect(materializeRepositoryConfig({ tooling: disabled.tooling }).tooling).toHaveProperty("respectGitignore", false);

    const invalidBoolean = structuredClone(legacy);
    Object.assign(invalidBoolean.tooling, { respectGitignore: "false" });
    expect(valid(invalidBoolean)).toBe(false);
  });

  it("requires declared nested fields and rejects unknown declarations", () => {
    const base = authorFixtureRepositoryConfiguration(materializeFixtureRepositoryConfig());
    expect(valid(base), JSON.stringify(validate.errors)).toBe(true);

    const missingPath = structuredClone(base);
    Reflect.deleteProperty(missingPath.tooling.paths, "tests");
    expect(valid(missingPath)).toBe(false);

    const missingPackageField = authorFixtureRepositoryConfiguration(explicitFixtureConfig({ testing: { packages: [{ path: "packages/core", source: "src", tests: "tests", environment: "node", coverage: "v8" }] } }));
    delete missingPackageField.tooling.testing.packages![0].coverage;
    expect(valid(missingPackageField)).toBe(false);

    const unknown = structuredClone(base);
    Object.assign(unknown.tooling.tools, { extra: {} });
    expect(valid(unknown)).toBe(false);

    const oldPathProjection = structuredClone(base);
    Object.assign(oldPathProjection, { paths: { source: "src" } });
    expect(valid(oldPathProjection)).toBe(false);

    const renamedUi = authorFixtureRepositoryConfiguration(explicitFixtureConfig({ applicationRoot: "client" }, { featureNames: ["orders"] }));
    Object.assign(renamedUi.applications.client.architecture.layers, { ui: "presentation" });
    expect(valid(renamedUi)).toBe(false);
  });

  it("round-trips optional reviewed dynamic loader declarations without adding a default", () => {
    const config = explicitFixtureConfig();
    expect(config.tooling).not.toHaveProperty("reviewedDynamicLoads");
    expect(valid(authorFixtureRepositoryConfiguration(config)), JSON.stringify(validate.errors)).toBe(true);

    const reviewedDynamicLoads = [{
      path: "packages/cli/src/commands/plugin.js",
      line: 8,
      column: 3,
      code: 'await import(pluginPath)',
      reason: "The plugin path is selected from the reviewed CLI plugin registry.",
    }];
    const proposed = materializeFixtureRepositoryConfig({
      ...config,
      tooling: { ...config.tooling, reviewedDynamicLoads },
    });
    expect(proposed.tooling.reviewedDynamicLoads).toEqual(reviewedDynamicLoads);
    expect(valid(authorFixtureRepositoryConfiguration(proposed)), JSON.stringify(validate.errors)).toBe(true);

    const resolved = resolveRepositoryConfig(proposed, "/repository");
    expect(resolved.model.tooling.reviewedDynamicLoads).toEqual(reviewedDynamicLoads);
    expect(materializeFixtureRepositoryConfig({ ...proposed, tooling: resolved.model.tooling }).tooling.reviewedDynamicLoads).toEqual(reviewedDynamicLoads);
  });

  it("rejects malformed or duplicate reviewed dynamic loader declarations", () => {
    const base = authorFixtureRepositoryConfiguration(explicitFixtureConfig());
    const invalidEntries = [
      { path: "packages/cli/src/*.js", line: 1, column: 1, code: "await import(pluginPath)", reason: "reviewed" },
      { path: "../outside.js", line: 1, column: 1, code: "await import(pluginPath)", reason: "reviewed" },
      { path: "packages/cli/src/plugin.txt", line: 1, column: 1, code: "await import(pluginPath)", reason: "reviewed" },
      { path: "packages/cli/src/plugin.js", line: 1, column: 1, code: " ", reason: "reviewed" },
      { path: "packages/cli/src/plugin.js", line: 1, column: 1, code: "await import(pluginPath)", reason: " " },
    ];
    for (const entry of invalidEntries) {
      const config = structuredClone(base);
      Object.assign(config.tooling, { reviewedDynamicLoads: [entry] });
      expect(() => resolveRepositoryConfig(config, "/repository")).toThrow(".monoatlas/config.yaml: incomplete or invalid explicit configuration:");
    }

    const duplicate = structuredClone(base);
    Object.assign(duplicate.tooling, { reviewedDynamicLoads: [
      { path: "packages/cli/src/plugin.js", line: 2, column: 4, code: "await import(pluginPath)", reason: "first review" },
      { path: "packages/cli/src/plugin.js", line: 2, column: 4, code: "await import(pluginPath)", reason: "second review" },
    ] });
    let duplicateError;
    try {
      resolveRepositoryConfig(duplicate, "/repository");
    } catch (error) {
      duplicateError = error;
    }
    expect(duplicateError).toBeInstanceOf(Error);
    expect((duplicateError as { issues: unknown[] }).issues).toContainEqual(expect.objectContaining({ code: "duplicate-reviewed-load" }));

    const invalidShape = structuredClone(base);
    Object.assign(invalidShape.tooling, { reviewedDynamicLoads: [{ path: "a.js", code: "import(x)" }] });
    expect(valid(invalidShape)).toBe(false);
  });

  it("matches resolver nullability and ESLint memory limits", () => {
    const nullable = authorFixtureRepositoryConfiguration(materializeFixtureRepositoryConfig({ tooling: {
      paths: { ...materializeFixtureRepositoryConfig().tooling.paths, tsconfig: null },
      tools: {
        eslint: { ...materializeFixtureRepositoryConfig().tooling.tools.eslint, maxOldSpaceSizeMb: null },
        knip: { ...materializeFixtureRepositoryConfig().tooling.tools.knip, enabled: false, config: null, project: null },
        typecheck: materializeFixtureRepositoryConfig().tooling.tools.typecheck,
        output: materializeFixtureRepositoryConfig().tooling.tools.output,
      },
    } }));
    expect(valid(nullable), JSON.stringify(validate.errors)).toBe(true);

    const tooSmall = structuredClone(nullable);
    tooSmall.tooling.tools.eslint.maxOldSpaceSizeMb = 1;
    expect(valid(tooSmall)).toBe(false);

    const minimum = structuredClone(nullable);
    minimum.tooling.tools.eslint.maxOldSpaceSizeMb = 256;
    expect(valid(minimum), JSON.stringify(validate.errors)).toBe(true);

    const enabledKnipWithoutConfig = structuredClone(nullable);
    enabledKnipWithoutConfig.tooling.tools.knip.enabled = true;
    expect(valid(enabledKnipWithoutConfig)).toBe(false);

    const enabledTypecheckWithoutProjects = structuredClone(nullable);
    enabledTypecheckWithoutProjects.tooling.tools.typecheck = {
      ...enabledTypecheckWithoutProjects.tooling.tools.typecheck, enabled: true, projects: [],
    };
    expect(valid(enabledTypecheckWithoutProjects)).toBe(false);
  });
});
