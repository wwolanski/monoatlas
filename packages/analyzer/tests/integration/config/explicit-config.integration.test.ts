/*
 * @scenario-id monoatlas-analyzer-config-explicit-config
 * @targets package:analyzer
 * @scenario requires a document and aggregates omissions before any defaults are resolved
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: requires a document and aggregates omissions before any defaults are resolved
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { validateRepositoryLayout } from "#src/features/configuration/composition/operations/node.js";
import { validateRuleConfiguration } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import { loadConfig, resolveRepositoryConfig, validateExplicitRepositoryConfig } from "@monoatlas/analyzer/config";
import { createConfig } from "@monoatlas/analyzer/eslint";

import { authoredFixtureConfig, explicitFixtureConfig } from "../../../../../tests/support/explicit-fixture-config.js";

const roots: string[] = [];
const root = () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-explicit-"));
  roots.push(directory);
  return directory;
};
afterEach(() => { for (const directory of roots.splice(0)) fs.rmSync(directory, { recursive: true, force: true }); });
const resolve = (config: unknown) => resolveRepositoryConfig(config, root()) as ReturnType<typeof resolveRepositoryConfig> & {
  tooling: { testing: { packages: unknown }; tools: { knip: { project: string | null; config: string | null; directory: string | null } } };
};

describe("explicit repository configuration", () => {
  it("requires a document and aggregates omissions before any defaults are resolved", () => {
    expect(() => loadConfig(root())).toThrow("Repository configuration is missing");
    const config = explicitFixtureConfig({ applicationRoot: "client" }, { featureNames: ["orders"] });
    Reflect.deleteProperty(config.tooling.paths, "packages");
    Reflect.deleteProperty(config.applications.client, "testing");
    Reflect.deleteProperty((config.applications.client.architecture as { decisions: object }).decisions, "ui-hooks");
    Reflect.deleteProperty(config.tooling.tools.typecheck, "enabled");
    expect(validateExplicitRepositoryConfig(config).map((entry) => entry.field)).toEqual(expect.arrayContaining([
      "tooling.paths.packages", "applications.client.testing", "applications.client.architecture.decisions.ui-hooks", "tooling.tools.typecheck.enabled",
    ]));
    expect(() => resolveRepositoryConfig(config, root())).toThrow("applications.client.testing");
    expect(() => createConfig({ config, applicationId: "client" })).toThrow("tooling.tools.typecheck.enabled");
  });

  it("keeps explicit null, false and empty declarations distinct from omissions", () => {
    const config = explicitFixtureConfig({
      applications: { web: { kind: "react-client", root: "apps/web", testing: null } },
      paths: { source: "apps/web/src", features: "apps/web/src/features", packages: null, tests: null, tsconfig: null },
      testing: { packages: null, roots: [] },
      tools: { eslint: { enabled: false }, typecheck: { enabled: false }, knip: { enabled: false, config: null, directory: null, project: null } },
      ignores: [],
    });
    const effective = resolve(config);
    expect(effective.applications.web.testing).toBeNull();
    expect(effective.tooling.testing).not.toHaveProperty("client");
    expect(effective.tooling.testing.packages).toBeNull();
    expect(effective.tooling.ignores).toEqual([]);
    expect(effective.tooling.tools.knip.project).toBeNull();
    expect(effective.tooling.tools.knip.config).toBeNull();
    expect(effective.tooling.tools.knip.directory).toBeNull();
    expect(createConfig({ config: effective, applicationId: "web" }).some((entry) => entry.name?.startsWith("monoatlas/vitest/"))).toBe(false);
  });

  it("keeps inspection control validation aligned with the explicit reader", () => {
    const ruleId = "QUALITY-002";
    const full = { enabled: true, severity: null, exceptions: [], options: {} };
    const readerIssues = (control: typeof full | boolean | Partial<typeof full>) => {
      const config = explicitFixtureConfig();
      Object.assign(config.tooling.rules, { [ruleId]: control });
      return validateExplicitRepositoryConfig(config)
        .filter(({ field }) => field.startsWith(`tooling.rules.${ruleId}`));
    };

    expect(readerIssues(full)).toEqual([]);
    expect(() => validateRuleConfiguration(lintMessageRegistry, { [ruleId]: full })).not.toThrow();
    expect(readerIssues(false)).toEqual([]);
    expect(() => validateRuleConfiguration(lintMessageRegistry, { [ruleId]: false })).not.toThrow();

    for (const field of Object.keys(full)) {
      const incomplete = { ...full };
      Reflect.deleteProperty(incomplete, field);
      expect(readerIssues(incomplete), field).not.toEqual([]);
      expect(() => validateRuleConfiguration(lintMessageRegistry, { [ruleId]: incomplete }), field).toThrow(`rules.${ruleId}`);
    }
  });

  it("rejects misspelled or legacy root declarations even when defaults could fill them", () => {
    const config = explicitFixtureConfig();
    Object.assign(config, { architeture: {} });
    Object.assign(config.tooling.tools.eslint, { enable: false });
    expect(validateExplicitRepositoryConfig(config).map((entry) => entry.field)).toEqual(expect.arrayContaining([
      "architeture", "tooling.tools.eslint.enable",
    ]));
    expect(() => resolveRepositoryConfig(config, root())).toThrow("Unknown declaration");

    const legacy = { configVersion: 1, applications: null, paths: { source: "src" }, architecture: {}, rules: {} };
    expect(validateExplicitRepositoryConfig(legacy).some(({ field }) => field === "configVersion")).toBe(true);
      expect(() => resolveRepositoryConfig(legacy, root())).toThrow(".monoatlas/config.yaml: incomplete or invalid explicit configuration:");
  });

  it("preserves unknown canonical fields unless extracting an exact resolved reader result", () => {
    const authored = explicitFixtureConfig();
    const malformed = { ...authored, root: "/repository", model: { applications: [] } };
    expect(explicitFixtureConfig(malformed)).toEqual(malformed);
    expect(validateExplicitRepositoryConfig(malformed).map(({ field }) => field)).toEqual(expect.arrayContaining(["root", "model"]));
    expect(() => resolveRepositoryConfig(malformed, "/repository")).toThrow(".monoatlas/config.yaml: incomplete or invalid explicit configuration:");

    const resolved = resolveRepositoryConfig(authored, "/repository");
    expect(authoredFixtureConfig(resolved)).toEqual(authored);
    const forged = { ...resolved, model: { applications: [] } };
    expect(authoredFixtureConfig(forged)).toEqual(forged);
  });

  it("checks library values as strictly as persisted YAML", () => {
    const config = explicitFixtureConfig();
    Object.assign(config.tooling.tools.eslint, { enabled: "false" });
    expect(() => resolve(config)).toThrow(".monoatlas/config.yaml: incomplete or invalid explicit configuration:");
    expect(() => createConfig({ config, applicationId: "client" })).toThrow("tooling.tools.eslint.enabled");
  });

  it("reports a filesystem unit with no declared architecture instead of inheriting a template", () => {
    const directory = root();
    fs.mkdirSync(path.join(directory, "client/src/features/orders"), { recursive: true });
    const config = explicitFixtureConfig({ applicationRoot: "client", featureNames: [], paths: { tsconfig: null },
      tools: { eslint: { enabled: false }, typecheck: { enabled: false }, knip: { enabled: false } } });
    const issues = validateRepositoryLayout(resolveRepositoryConfig(config, directory));
    expect(issues.find((entry) => entry.code === "undeclared-unit")).toMatchObject({ field: "applications.client.units" });

    const declared = explicitFixtureConfig({ applicationRoot: "client", paths: { tsconfig: null },
      tools: { eslint: { enabled: false }, typecheck: { enabled: false }, knip: { enabled: false } } }, { featureNames: ["orders"] });
    expect(validateRepositoryLayout(resolveRepositoryConfig(declared, directory)))
      .not.toEqual(expect.arrayContaining([expect.objectContaining({ code: "undeclared-unit" })]));
  });

  it("does not require disabled application tests", () => {
    const directory = root();
    fs.mkdirSync(path.join(directory, "apps/web/src/features"), { recursive: true });
    fs.mkdirSync(path.join(directory, "apps/web"), { recursive: true });
    fs.writeFileSync(path.join(directory, "apps/web/package.json"), JSON.stringify({ name: "web", private: true }));
    const config = explicitFixtureConfig({
      applications: { web: { kind: "react-client", root: "apps/web", testing: null } },
      paths: { source: "apps/web/src", features: "apps/web/src/features", packages: null, tests: null, tsconfig: null },
      typescript: { projects: [], lintProject: null },
      tools: { typecheck: { enabled: false }, knip: { enabled: false } },
    });
    expect(validateRepositoryLayout(resolveRepositoryConfig(config, directory), { command: "lint" })).toEqual([]);
  });

  it("requires an explicit nonempty project selection for an enabled typecheck", () => {
    const config = explicitFixtureConfig();
    config.tooling.tools.typecheck = { ...config.tooling.tools.typecheck, enabled: true, projects: [] };
    expect(() => resolve(config)).toThrow("tooling.tools.typecheck.projects");
  });

  it("requires a Knip config file when the executor is enabled", () => {
    const disabled = explicitFixtureConfig();
    Object.assign(disabled.tooling.tools.knip, { enabled: false, config: null });
    expect(resolve(disabled).tooling.tools.knip.config).toBeNull();
    const enabled = explicitFixtureConfig();
    Object.assign(enabled.tooling.tools.knip, { enabled: true, config: null });
    expect(() => resolve(enabled)).toThrow("tooling.tools.knip.config");
  });
});
