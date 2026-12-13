import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Ajv } from "ajv";
import { afterEach, describe, expect, it } from "vitest";
import { stringify } from "yaml";

import { inspectRepositoryPath } from "@monoatlas/analyzer";
import { getRepositoryModelReference, inspectRepositoryModelReference, inspectRepositoryModelPath, resolveRepositoryModel, repositoryModelConfigSchema, validateRepositoryModelConfig } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../../../scripts/acceptance/fixtures/repository-model.mjs";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
const configFor = () => {
  const config = repositoryModelConfig({ apps: [], servers: [], unmanaged: [], packages: [
    { id: "money", workspaceId: "money", root: "packages/money", name: "@shop/money", capabilities: ["browser", "node"] },
  ] });
  config.packages.money.contract = { kind: "pure", distribution: "publishable", entries: {
    ".": { source: "src/index.ts", capabilities: ["browser", "node"], kind: "runtime" },
  } };
  return config;
};

describe("explicit package contracts", () => {
  it("matches full reference inspection across owners, package reviews and unmanaged paths", () => {
    const config = repositoryModelConfig();
    config.packages.domain.policy.layout = "layered";
    const reference = getRepositoryModelReference(config);
    for (const target of ["packages/domain/src/domain/value.ts", "apps/storefront/src/features/orders",
      "services/api/src/modules/orders", "misc/example", "."]) {
      expect(inspectRepositoryModelPath(config, target)).toEqual(inspectRepositoryModelReference(reference, target));
    }
  });

  it("preserves explicit declarations and never supplies an absent contract", () => {
    const config = configFor();
    const before = structuredClone(config);
    expect(validateRepositoryModelConfig(config)).toEqual([]);
    expect(new Ajv({ strict: false }).compile(repositoryModelConfigSchema)(config)).toBe(true);
    expect(resolveRepositoryModel(config).packages[0].contract).toEqual(config.packages.money.contract);
    expect(config).toEqual(before);
    delete config.packages.money.contract;
    expect(resolveRepositoryModel(config).packages[0]).not.toHaveProperty("contract");
    expect(inspectRepositoryModelPath(config, "packages/money/src/index.ts").package!.status).toBe("undeclared");
  });

  it.each([
    ["source traversal", (entry: { source: string; capabilities: string[]; kind: string }) => { entry.source = "../other.ts"; }, "invalid-path"],
    ["undeclared host", (entry: { source: string; capabilities: string[]; kind: string }) => { entry.capabilities = ["tooling"]; }, "undeclared-capability"],
    ["nonportable pure", (entry: { source: string; capabilities: string[]; kind: string }) => { entry.capabilities = ["node"]; }, "portable-entry-required"],
    ["tooling without capability", (entry: { source: string; capabilities: string[]; kind: string }) => { entry.kind = "tooling"; }, "tooling-capability-required"],
  ])("rejects %s", (_label, mutate, code) => {
    const config = configFor();
    mutate(config.packages.money.contract!.entries["."]);
    expect(validateRepositoryModelConfig(config)).toEqual(expect.arrayContaining([expect.objectContaining({ code })]));
  });

  it.each(["./../private", "./nested//private", "./nested/./private"])("rejects malformed public subpath %s", (subpath) => {
    const config = configFor();
    config.packages.money.contract!.entries[subpath] = config.packages.money.contract!.entries["."];
    expect(validateRepositoryModelConfig(config)).toEqual(expect.arrayContaining([expect.objectContaining({ code: "invalid-subpath" })]));
  });

  it("requires complete entry declarations and rejects unknown contract fields", () => {
    const config = configFor();
    Reflect.deleteProperty(config.packages.money.contract!.entries["."], "capabilities");
    expect(validateRepositoryModelConfig(config).length).toBeGreaterThan(0);
    expect(new Ajv({ strict: false }).compile(repositoryModelConfigSchema)(config)).toBe(false);
    config.packages.money.contract!.entries["."].capabilities = ["browser", "node"];
    Object.assign(config.packages.money.contract!, { runtime: "universal" });
    expect(validateRepositoryModelConfig(config).length).toBeGreaterThan(0);
  });

  it("separates package activation, rule controls and inspection execution", () => {
    const config = configFor();
    config.tooling.rules["BOUNDARY-045"] = { enabled: false, severity: "warning", exceptions: ["packages/money/src/legacy.ts"], options: {} };
    let inspection = inspectRepositoryModelPath(config, "packages/money/src/index.ts");
    expect(inspection.ruleApplications.find(({ ruleId }) => ruleId === "BOUNDARY-045")).toMatchObject({
      applicability: "applicable", controls: { enabled: false, severity: "warning" }, execution: { status: "not-run" },
    });
    expect(inspection.context!.rules).toContain("BOUNDARY-045");
    config.packages.money.policy.enabled = false;
    inspection = inspectRepositoryModelPath(config, "packages/money/src/index.ts");
    expect(inspection.ruleApplications).toEqual([]);
    expect(inspection.context!.rules).toEqual([]);
    expect(inspection.package!.enabled).toBe(false);
    expect(inspection.coverage).toBeNull();
  });

  it("does not assign package public declaration obligations to a client application", () => {
    const config = repositoryModelConfig({ servers: [], unmanaged: [], packages: [] });
    const inspection = inspectRepositoryModelPath(config, "apps/storefront/src/app/main.ts");
    expect(inspection.ruleApplications.some(({ ruleId }) => ["API-007", "DEPS-016"].includes(ruleId))).toBe(false);
  });

  it("keeps flat roleless and explains auto using directory observations", () => {
    const config = configFor();
    config.packages.money.policy.layers.domain = "core";
    config.packages.money.policy.layers.application = "use-cases";
    const target = "packages/money/core/value.ts";
    const directories = ["packages/money/core", "packages/money/use-cases"];
    expect(inspectRepositoryModelPath(config, target, { directories }).role).toBeNull();
    config.packages.money.policy.layout = "auto";
    expect(inspectRepositoryModelPath(config, target).package!.roleActivation).toBe("unobserved");
    expect(inspectRepositoryModelPath(config, target, { directories: directories.slice(0, 1) }).role).toBeNull();
    expect(inspectRepositoryModelPath(config, target, { directories }).role).toBe("domain");
    config.packages.money.policy.layout = "layered";
    expect(inspectRepositoryModelPath(config, target).role).toBe("domain");
    config.packages.money.policy.enabled = false;
    expect(inspectRepositoryModelPath(config, target, { directories }).role).toBeNull();
  });

  it("Node inspection observes empty layer directories without running checks", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-package-contract-"));
    roots.push(root);
    const config = configFor();
    config.packages.money.policy.layout = "auto";
    fs.mkdirSync(path.join(root, ".monoatlas"));
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), stringify(config));
    for (const role of ["domain", "application"] as const) fs.mkdirSync(path.join(root, "packages/money", config.packages.money.policy.layers[role]), { recursive: true });
    const request = { root, target: `packages/money/${config.packages.money.policy.layers.domain}/value.ts` };
    const result = inspectRepositoryPath(request);
    expect(result.role).toBe("domain");
    expect(result.package!.contract!.kind).toBe("pure");
    expect(result.analysis.status).toBe("not-run");
    expect(result.coverage).toMatchObject({ apiVersion: "monoatlas.control-coverage/v1", analysis: { status: "not-run" } });
  });
});
