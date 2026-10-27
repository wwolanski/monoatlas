import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Ajv from "ajv";
import { parse } from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { repositoryConfigSchema, materializeRepositoryConfig } from "@repoatlas/analyzer/architecture";
import { seedWorkspace } from "@repoatlas/analyzer/workspace";

const validate = new Ajv({ allErrors: true, strict: false }).compile(repositoryConfigSchema);
const roots = [];
const valid = (value) => validate(value);

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("repository configuration JSON schema", () => {
  it("accepts complete materialized no-application and application documents", () => {
    const noApplication = materializeRepositoryConfig();
    expect(valid(noApplication), JSON.stringify(validate.errors)).toBe(true);
    expect(noApplication.applications).toBeNull();
    expect(valid(materializeRepositoryConfig({
      applications: { client: { kind: "react-client", root: "client" } },
      architecture: null,
    })), JSON.stringify(validate.errors)).toBe(true);
  });

  it("accepts configuration documents emitted by seed and init materialization", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-schema-seed-"));
    roots.push(root);
    const seed = seedWorkspace(root, { featureName: "orders", applications: { client: { kind: "react-client", root: "client" } } });
    const configPath = path.join(root, ".repoatlas/config.yaml");
    expect(seed.files).toContain(".repoatlas/config.yaml");
    expect(valid(parse(fs.readFileSync(configPath, "utf8"))), JSON.stringify(validate.errors)).toBe(true);
    expect(valid(materializeRepositoryConfig({ applications: null, architecture: null })), JSON.stringify(validate.errors)).toBe(true);
  });

  it("requires declared nested fields and rejects unknown declarations", () => {
    const base = materializeRepositoryConfig();
    const missingPath = structuredClone(base);
    delete missingPath.paths.tests;
    expect(valid(missingPath)).toBe(false);

    const missingPackageField = materializeRepositoryConfig({
      testing: { packages: [{ path: "packages/core" }] },
    });
    delete missingPackageField.testing.packages[0].coverage;
    expect(valid(missingPackageField)).toBe(false);

    const unknown = structuredClone(base);
    unknown.tools.extra = {};
    expect(valid(unknown)).toBe(false);

    const applicationPaths = materializeRepositoryConfig({ applications: { client: { kind: "react-client", root: "client" } } });
    applicationPaths.paths.source = "src";
    expect(valid(applicationPaths)).toBe(false);

    const renamedUi = materializeRepositoryConfig({ architecture: {} });
    renamedUi.architecture.layers.ui = "presentation";
    expect(valid(renamedUi)).toBe(false);
  });

  it("accepts explicit nulls while keeping architecture and scaffolding structure strict", () => {
    const config = materializeRepositoryConfig({ architecture: null, scaffolding: null, testing: { packages: null } });
    expect(valid(config), JSON.stringify(validate.errors)).toBe(true);
    const incompleteArchitecture = structuredClone(config);
    incompleteArchitecture.architecture = { profile: "feature-layered", version: 2 };
    expect(valid(incompleteArchitecture)).toBe(false);
  });

  it("matches resolver nullability and ESLint memory limits", () => {
    const nullable = materializeRepositoryConfig({
      paths: { tsconfig: null },
      tools: {
        eslint: { maxOldSpaceSizeMb: null },
        knip: { enabled: false, config: null, project: null },
      },
    });
    expect(valid(nullable), JSON.stringify(validate.errors)).toBe(true);
    const applicationNullable = materializeRepositoryConfig({
      applications: { client: { kind: "react-client", root: "client" } },
      paths: { tsconfig: null },
      tools: { knip: { enabled: false, config: null, project: null } },
    });
    expect(valid(applicationNullable), JSON.stringify(validate.errors)).toBe(true);

    const tooSmall = structuredClone(nullable);
    tooSmall.tools.eslint.maxOldSpaceSizeMb = 1;
    expect(valid(tooSmall)).toBe(false);

    const minimum = structuredClone(nullable);
    minimum.tools.eslint.maxOldSpaceSizeMb = 256;
    expect(valid(minimum), JSON.stringify(validate.errors)).toBe(true);

    const enabledKnipWithoutConfig = structuredClone(nullable);
    enabledKnipWithoutConfig.tools.knip.enabled = true;
    expect(valid(enabledKnipWithoutConfig)).toBe(false);

    const enabledTypecheckWithoutProjects = materializeRepositoryConfig({
      tools: { typecheck: { enabled: true, projects: [] } },
    });
    expect(valid(enabledTypecheckWithoutProjects)).toBe(false);
  });
});
