import { describe, expect, it } from "vitest";

import { resolveUiPolicies } from "#src/features/architecture/composition/ui-policy.js";
import { authorRepositoryConfiguration } from "#src/features/architecture/domain/owner-architecture-config.js";
import { readRepositoryConfiguration, validateRepositoryModelConfig } from "#src/features/architecture/domain/repository-model.js";
import type { RepositoryModel } from "#src/features/architecture/domain/repository-model.types.js";

import { repositoryModelConfig } from "../../../../../../../scripts/acceptance/fixtures/repository-model.mjs";

function repositoryFixture(value: object): RepositoryModel {
  if (!("applications" in value) || !("packages" in value) || !("tooling" in value)) throw new TypeError("Incomplete repository fixture");
  return value as RepositoryModel;
}

const model = (decisions: Record<string, unknown> = {}) => repositoryFixture({
  tooling: { rules: {} }, packages: [], applications: [{ id: "web", workspaceId: "web", root: "apps/web", paths: { source: "apps/web/src" }, profile: { id: "react-client" }, owner: { kind: "application", applicationId: "web", workspaceId: "web" }, architecture: { decisions, features: {} }, rules: {}, units: [{ id: "catalog", path: "apps/web/src/features/catalog", owner: { kind: "business-unit", applicationId: "web", unitId: "catalog", workspaceId: "web" } }] }],
});

describe("UI policy projection", () => {
  it("does not activate new requirements for older declarations", () => {
    expect(resolveUiPolicies(model()).applications).toEqual([]);
  });
  it("retains an audit-only declaration without activating a rule", () => {
    const result = resolveUiPolicies(model({ "ui-style-integrity": { moduleExports: null, customProperties: null, behavioralSelectors: false, unusedPrivateExports: false, cascadeConflicts: false, inventoryAudit: true } }));
    expect(result.applications).toEqual([]);
    expect(result.audits).toHaveLength(1);
  });
  it("qualifies paths and excludes nested owners from the parent application", () => {
    const result = resolveUiPolicies(model({ "ui-style-integrity": { moduleExports: { semantics: "css-modules", exportConvention: "as-is", importBindings: "default" }, customProperties: null, behavioralSelectors: false, unusedPrivateExports: false, cascadeConflicts: false, inventoryAudit: true } }));
    expect(result.applications).toHaveLength(1);
    expect(result.applications[0]).toMatchObject({ ruleId: "STYLE-007", repositoryScope: { kind: "application", applicationId: "web" }, target: { paths: ["apps/web/src"], excludedPaths: ["apps/web/src/features/catalog"] } });
    expect(result.audits[0]).toMatchObject({ owner: "application:web", workspaceId: "web", excludedPaths: ["apps/web/src/features/catalog"] });
  });
  it("rejects unknown owners in cross-owner policy", () => {
    expect(() => resolveUiPolicies(model({ "ui-presentation-policy": { affects: [{ owner: "package:missing", paths: ["."] }], signals: [] } }))).toThrow(/Unknown UI policy owner/);
  });
});

describe("cross-owner UI policies", () => {
  const policy = { affects: [{ owner: "application:web", paths: ["src"] }], signals: [{ source: { kind: "global", name: "innerWidth" }, operation: "read", firstArgument: null, allowed: [] }] };
  const twoOwners = (second: unknown) => {
    const base = model({ "ui-presentation-policy": policy });
    const first = base.applications[0];
    return repositoryFixture({ ...base, applications: [first, { ...first, id: "other", workspaceId: "other", root: "apps/other", paths: { ...first.paths, source: "apps/other/src" }, owner: { kind: "application", applicationId: "other", workspaceId: "other" }, architecture: { ...first.architecture, decisions: { "ui-presentation-policy": second }, features: {} }, units: [] }] });
  };
  it("combines equal declarations for one target and retains both origins", () => {
    const applications = resolveUiPolicies(twoOwners(policy)).applications;
    expect(applications).toHaveLength(1);
    expect(applications[0].origins).toEqual(expect.arrayContaining([expect.objectContaining({ owner: "application:web" }), expect.objectContaining({ owner: "application:other" })]));
  });
  it("rejects conflicting declarations with both owners", () => {
    expect(() => resolveUiPolicies(twoOwners({ ...policy, signals: [{ ...policy.signals[0], operation: "call" }] }))).toThrow(/application:web.*application:other/);
  });
  it("keeps independent targets separate", () => {
    expect(resolveUiPolicies(twoOwners({ ...policy, affects: [{ owner: "application:other", paths: ["src"] }] })).applications).toHaveLength(2);
  });
  it("retains nested-owner exclusions in resolved affects", () => {
    const result = resolveUiPolicies(model({ "ui-presentation-policy": policy }));
    expect(result.applications[0].parameters).toMatchObject({ decision: { affects: [{ owner: "application:web", paths: ["apps/web/src"], excludedPaths: ["apps/web/src/features/catalog"] }] } });
  });
  it("rejects paths explicitly attributed to a nested owner", () => {
    expect(() => resolveUiPolicies(model({ "ui-presentation-policy": { ...policy, affects: [{ owner: "application:web", paths: ["src/features/catalog/component.tsx"] }] } }))).toThrow(/business-unit:web:catalog/);
  });
});

describe("configuration validation", () => {
  it("round-trips an explicit decision and rejects an unknown owner on read", () => {
    const config = repositoryModelConfig();
    const value = { affects: [{ owner: "application:admin", paths: ["src"] }], signals: [{ source: { kind: "global", name: "innerWidth" }, operation: "read", firstArgument: null, allowed: [] }] };
    Object.assign(config.applications.storefront.architecture.decisions, { "ui-presentation-policy": value });
    const authored = authorRepositoryConfiguration(config);
    expect(validateRepositoryModelConfig(authored)).toEqual([]);
    expect(readRepositoryConfiguration(authored).applications.storefront.architecture).toMatchObject({ decisions: { "ui-presentation-policy": value } });
    value.affects[0].owner = "application:missing";
    Object.assign(authored.applications.storefront.architecture.decisions, { "ui-presentation-policy": value });
    expect(validateRepositoryModelConfig(authored)).toEqual(expect.arrayContaining([expect.objectContaining({ code: "invalid-ui-policy", message: expect.stringContaining("application:missing") })]));
    expect(() => readRepositoryConfiguration(authored)).toThrow(/application:missing/);
  });
});

describe("DOM contract scope conflicts", () => {
  it("rejects overlapping foreign affects and permits disjoint targets", () => {
    const base = model();
    const first = base.applications[0];
    const decision = (paths: string[]) => ({ enforce: { readAttributes: false, readCustomProperties: false, readContainers: false, writeAttributes: false, writeCustomProperties: false, writeContainers: false }, definitions: [{ kind: "attribute", name: "data-pane", paths: ["src"], visibility: "public", affects: [{ owner: "application:web", paths }], consumers: [], writers: [], values: [] }], external: [] });
    const owner = (id: string, paths: string[]) => ({ ...first, id, workspaceId: id, root: `apps/${id}`, paths: { ...first.paths, source: `apps/${id}/src` }, owner: { kind: "application", applicationId: id, workspaceId: id }, architecture: { ...first.architecture, decisions: { "ui-dom-contracts": decision(paths) }, features: {} }, units: [] });
    const make = (second: string[]) => repositoryFixture({ ...base, applications: [first, owner("one", ["src/shared"]), owner("two", second)] });
    expect(() => resolveUiPolicies(make(["src/shared/components"]))).toThrow(/Conflicting UI contract.*application:one.*application:two/);
    expect(resolveUiPolicies(make(["src/other"])).catalog).toHaveLength(2);
  });
});

describe("package feature ownership", () => {
  it("resolves feature roots and rejects attribution to the parent package", () => {
    const base = model();
    const pkg = { id: "lib", root: "packages/lib", workspaceId: "lib", owner: { kind: "package", packageId: "lib", workspaceId: "lib" }, policy: { enabled: true, layout: "feature-layered", layers: { application: "src/features/{feature}/application", infrastructure: "src/features/{feature}/infrastructure", composition: "src/features/{feature}/composition", domain: "src/features/{feature}/domain", ui: "src/features/{feature}/ui" }, features: { catalog: { portable: null } }, portable: null } };
    const decision = (owner: string, paths: string[]) => ({ affects: [{ owner, paths }], signals: [{ source: { kind: "global", name: "innerWidth" }, operation: "read", firstArgument: null, allowed: [] }] });
    const make = (owner: string, paths: string[]) => repositoryFixture({ ...base, packages: [pkg], applications: [{ ...base.applications[0], architecture: { ...base.applications[0].architecture, decisions: { "ui-presentation-policy": decision(owner, paths) }, features: {} } }] });
    expect(resolveUiPolicies(make("package:lib:catalog", ["ui"])).applications[0].target.paths).toEqual(["packages/lib/src/features/catalog/ui"]);
    expect(() => resolveUiPolicies(make("package:lib", ["src/features/catalog/ui"]))).toThrow(/package:lib:catalog/);
  });
});

describe("independent typed lint and local contracts", () => {
  it("projects a selected typed switch even when the package policy is disabled", () => {
    const base = model();
    const pkg = { id: "types", root: "packages/types", workspaceId: "types", owner: { kind: "package", packageId: "types", workspaceId: "types" }, policy: { enabled: false, sourceLint: false, typedSwitchExhaustiveness: true, portable: null } };
    const applications = resolveUiPolicies(repositoryFixture({ ...base, packages: [pkg] })).applications;
    expect(applications).toEqual([expect.objectContaining({ ruleId: "TYPESCRIPT-008", repositoryScope: { kind: "package", packageId: "types" }, target: expect.objectContaining({ paths: ["packages/types"] }) })]);
  });
  it("rejects overlapping local contracts and keeps disjoint declarations", () => {
    const def = (path: string) => ({ kind: "attribute", name: "data-pane", paths: [path], visibility: "private", affects: [], consumers: [], writers: [], values: [] });
    const make = (second: string) => model({ "ui-dom-contracts": { enforce: { readAttributes: false, readCustomProperties: false, readContainers: false, writeAttributes: false, writeCustomProperties: false, writeContainers: false }, definitions: [def("src/ui"), def(second)], external: [] } });
    expect(() => resolveUiPolicies(make("src/ui/components"))).toThrow(/Conflicting UI contract/);
    expect(resolveUiPolicies(make("src/other")).catalog).toHaveLength(2);
  });
});
