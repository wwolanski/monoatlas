import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import Ajv from "ajv";
import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";

import { repositoryConfigSchema, materializeRepositoryConfig } from "@repoatlas/analyzer/architecture";
import { resolveRepositoryConfig } from "@repoatlas/analyzer/config";
import { seedWorkspace } from "@repoatlas/analyzer/workspace";

import { explicitFixtureConfig } from "../../../../../../tests/support/explicit-fixture-config.js";

const validate = new Ajv({ allErrors: true, strict: false }).compile(repositoryConfigSchema);
const roots = [];
const valid = (value) => validate(value);
const app = (root, units = ["orders"]) => ({
  workspaceId: root === "." ? "root" : root.replaceAll("/", "-"),
  profile: { id: "react-client", version: 1 },
  units,
  architecture: explicitFixtureConfig({ applicationRoot: root }, { featureNames: units }).applications.client.architecture,
  testing: null,
  scaffolding: null,
  rules: {},
});

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("repository configuration JSON schema", () => {
  it("accepts the same explicit owner shape for one or many applications, with no version switch", () => {
    const one = explicitFixtureConfig({ applicationRoot: "client" }, { featureNames: ["orders"] });
    expect(valid(one), JSON.stringify(validate.errors)).toBe(true);
    expect(one).not.toHaveProperty("configVersion");

    const many = structuredClone(one);
    many.workspaces.admin = { root: "apps/admin", manifest: "apps/admin/package.json" };
    many.applications.admin = app("apps/admin");
    expect(valid(many), JSON.stringify(validate.errors)).toBe(true);

    for (const configVersion of [1, 2]) {
      expect(valid({ ...one, configVersion })).toBe(false);
      expect(() => resolveRepositoryConfig({ ...one, configVersion }, "/repository")).toThrow();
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
    expect(() => resolveRepositoryConfig(legacy, "/repository")).toThrow();
  });

  it("accepts configuration documents emitted by seed materialization", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-schema-seed-"));
    roots.push(root);
    const seed = seedWorkspace(root, { featureName: "orders", applications: { client: { kind: "react-client", root: "client" } } });
    const configPath = path.join(root, ".repoatlas/config.yaml");
    expect(seed.files).toContain(".repoatlas/config.yaml");
    const parsed = parse(fs.readFileSync(configPath, "utf8"));
    expect(valid(parsed), JSON.stringify(validate.errors)).toBe(true);
    expect(parsed).not.toHaveProperty("configVersion");
  });

  it("requires declared nested fields and rejects unknown declarations", () => {
    const base = materializeRepositoryConfig();
    expect(valid(base), JSON.stringify(validate.errors)).toBe(true);

    const missingPath = structuredClone(base);
    delete missingPath.tooling.paths.tests;
    expect(valid(missingPath)).toBe(false);

    const missingPackageField = explicitFixtureConfig({ testing: { packages: [{ path: "packages/core", source: "src", tests: "tests", environment: "node", coverage: "v8" }] } });
    delete missingPackageField.tooling.testing.packages[0].coverage;
    expect(valid(missingPackageField)).toBe(false);

    const unknown = structuredClone(base);
    unknown.tooling.tools.extra = {};
    expect(valid(unknown)).toBe(false);

    const oldPathProjection = structuredClone(base);
    oldPathProjection.paths = { source: "src" };
    expect(valid(oldPathProjection)).toBe(false);

    const renamedUi = explicitFixtureConfig({ applicationRoot: "client" }, { featureNames: ["orders"] });
    renamedUi.applications.client.architecture.layers.ui = "presentation";
    expect(valid(renamedUi)).toBe(false);
  });

  it("matches resolver nullability and ESLint memory limits", () => {
    const nullable = materializeRepositoryConfig({ tooling: {
      paths: { ...materializeRepositoryConfig().tooling.paths, tsconfig: null },
      tools: {
        eslint: { ...materializeRepositoryConfig().tooling.tools.eslint, maxOldSpaceSizeMb: null },
        knip: { ...materializeRepositoryConfig().tooling.tools.knip, enabled: false, config: null, project: null },
        typecheck: materializeRepositoryConfig().tooling.tools.typecheck,
        output: materializeRepositoryConfig().tooling.tools.output,
      },
    } });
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
