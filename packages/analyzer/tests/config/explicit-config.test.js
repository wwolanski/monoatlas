import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { materializeRepositoryConfig } from "@repoatlas/analyzer/architecture";
import { createConfig, loadConfig, resolveRepositoryConfig, validateExplicitRepositoryConfig } from "@repoatlas/analyzer/config";
import { validateRepositoryLayout } from "@/config/validate-layout.js";

const roots = [];
const root = () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-explicit-"));
  roots.push(directory);
  return directory;
};
afterEach(() => { for (const directory of roots.splice(0)) fs.rmSync(directory, { recursive: true, force: true }); });
const resolve = (config) => resolveRepositoryConfig(config, root(), { discoverTools: false });

describe("explicit repository configuration", () => {
  it("requires a document and aggregates omissions before any defaults are resolved", () => {
    expect(() => loadConfig(root())).toThrow("Repository configuration is missing");
    const config = materializeRepositoryConfig({ applications: { client: { kind: "react-client", root: "client", testing: {} } }, architecture: {} });
    delete config.paths.packages;
    delete config.applications.client.testing;
    delete config.architecture.decisions["ui-hooks"];
    delete config.tools.typecheck.enabled;
    expect(validateExplicitRepositoryConfig(config).map((entry) => entry.field)).toEqual(expect.arrayContaining([
      "paths.packages", "applications.client.testing", "architecture.decisions.ui-hooks", "tools.typecheck.enabled",
    ]));
    expect(() => resolve(config)).toThrow("applications.client.testing");
    expect(() => createConfig({ config })).toThrow("tools.typecheck.enabled");
  });

  it("keeps explicit null, false and empty declarations distinct from omissions", () => {
    const config = materializeRepositoryConfig({
      applications: { web: { kind: "react-client", root: "apps/web", testing: null } },
      architecture: null, scaffolding: null, testing: { packages: null, roots: [] },
      tools: { eslint: { enabled: false }, typecheck: { enabled: false }, knip: { enabled: false, config: null, directory: null, project: null } },
      ignores: [],
    });
    const effective = resolve(config);
    expect(effective.architecture).toBeNull();
    expect(effective.applications.web.testing).toBeNull();
    expect(effective.testing).not.toHaveProperty("client");
    expect(effective.testing.packages).toBeNull();
    expect(effective.ignores).toEqual([]);
    expect(effective.tools.knip.project).toBeNull();
    expect(effective.tools.knip.config).toBeNull();
    expect(effective.tools.knip.directory).toBeNull();
    expect(createConfig({ config: effective }).some((entry) => entry.name?.startsWith("repoatlas/vitest/"))).toBe(false);
  });

  it("does not accept misspelled sections or fields even when defaults could fill them", () => {
    const config = materializeRepositoryConfig();
    config.architeture = {};
    config.tools.eslint.enable = false;
    expect(validateExplicitRepositoryConfig(config).filter((entry) => entry.code === "unknown-declaration").map((entry) => entry.field))
      .toEqual(["architeture", "tools.eslint.enable"]);
    expect(() => resolve(config)).toThrow("Unknown configuration declaration");
  });

  it("checks library values as strictly as persisted YAML", () => {
    const config = materializeRepositoryConfig({ tools: { eslint: { enabled: "false" } } });
    expect(() => resolve(config)).toThrow("enabled must be a boolean");
    expect(() => createConfig({ config })).toThrow("enabled must be a boolean");
  });

  it("refuses a filesystem feature with no declared decisions instead of inheriting a template", () => {
    const directory = root();
    fs.mkdirSync(path.join(directory, "src/features/orders"), { recursive: true });
    const raw = materializeRepositoryConfig({ architecture: {}, paths: { source: "src", features: "src/features", tsconfig: null },
      tools: { eslint: { enabled: false }, typecheck: { enabled: false }, knip: { enabled: false } } });
    const config = resolveRepositoryConfig(raw, directory, { discoverTools: false });
    const issues = validateRepositoryLayout(config);
    expect(issues.find((entry) => entry.code === "undeclared-feature")).toMatchObject({ field: "architecture.features.orders" });
    const declared = materializeRepositoryConfig(raw, { featureNames: ["orders"] });
    expect(validateRepositoryLayout(resolveRepositoryConfig(declared, directory, { discoverTools: false })))
      .not.toEqual(expect.arrayContaining([expect.objectContaining({ code: "undeclared-feature" })]));
  });

  it("does not mutate the resolved document when creating ESLint configuration", () => {
    const effective = resolve(materializeRepositoryConfig());
    const before = structuredClone(effective);
    createConfig({ config: effective });
    expect(effective).toEqual(before);
  });

  it("does not require disabled application tests or inactive package layer directories", () => {
    const directory = root();
    for (const name of ["client/src/features", "packages/money"]) fs.mkdirSync(path.join(directory, name), { recursive: true });
    const config = materializeRepositoryConfig({
      applications: { client: { kind: "react-client", root: "client", testing: null } },
      paths: { packages: "packages", tsconfig: null }, typescript: { projects: [], lintProject: null },
      packagePolicy: { packages: { "packages/money": { layout: "flat" } } },
      tools: { typecheck: { enabled: false }, knip: { enabled: false } },
    });
    expect(validateRepositoryLayout(resolveRepositoryConfig(config, directory, { discoverTools: false }), { command: "lint" })).toEqual([]);
  });

  it("requires an explicit nonempty project selection for an enabled typecheck", () => {
    expect(() => resolve(materializeRepositoryConfig({ tools: { typecheck: { enabled: true, projects: [] } } })))
      .toThrow("projects must list at least one project");
  });

  it("requires a Knip config file when the executor is enabled", () => {
    const disabled = materializeRepositoryConfig({ tools: { knip: { enabled: false, config: null } } });
    expect(resolve(disabled).tools.knip.config).toBeNull();
    const enabled = materializeRepositoryConfig({ tools: { knip: { enabled: true, config: null } } });
    expect(() => resolve(enabled)).toThrow("tools.knip.config must name a configuration file when Knip is enabled");
  });
});
