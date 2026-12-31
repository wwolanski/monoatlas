import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { checkReferenceStructure } from "#src/features/analysis/composition/operations/reference-structure.js";
import { checkSourceDirectory } from "#src/features/analysis/composition/operations/source-directory.js";
import { checkPortableStructure } from "#src/features/analysis/infrastructure/checks/reference-structure.js";
import { createPortableArchitecture, portableScopes, type RepositoryModel } from "#src/features/architecture/index.js";
import { observeRepositorySelection } from "#src/features/repository/selection.js";
import { isUntouchedOptionalSeedCommentTemplate } from "#src/features/seed/index.js";

const roots: string[] = [];
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-portable-structure-"));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("portable module structure", () => {
  it("reports only tracked markers in declared open architecture directories using the shared Git selection", () => {
    const root = fixture();
    execFileSync("git", ["init", "-q"], { cwd: root });
    execFileSync("git", ["config", "user.email", "test@example.invalid"], { cwd: root });
    execFileSync("git", ["config", "user.name", "MonoAtlas tests"], { cwd: root });
    const feature = "src/features/orders";
    const empty = `${feature}/application/ports`;
    const required = `${feature}/domain`;
    const marker = `${empty}/.gitkeep`;
    const starter = `${feature}/application/routes.ts`;
    const declaration = `${feature}/application/routes.d.ts`;
    const edited = `${feature}/application/changed-routes.ts`;
    const comment = "/**\n * Assemble application routes from feature public APIs here.\n * Add router-specific code only when the routing integration is selected.\n */\n";
    fs.mkdirSync(path.join(root, empty), { recursive: true });
    fs.mkdirSync(path.join(root, required), { recursive: true });
    fs.writeFileSync(path.join(root, marker), "");
    fs.writeFileSync(path.join(root, required, ".gitkeep"), "");
    fs.mkdirSync(path.join(root, feature, "application"), { recursive: true });
    fs.writeFileSync(path.join(root, starter), comment);
    fs.writeFileSync(path.join(root, declaration), comment);
    fs.writeFileSync(path.join(root, edited), comment + "// author note\n");
    execFileSync("git", ["add", marker, `${required}/.gitkeep`, starter, declaration, edited], { cwd: root });
    execFileSync("git", ["commit", "-qm", "markers"], { cwd: root });
    const scope = { name: "orders", root: feature, layers: {}, portable: { extensions: { feature: true, "ports-and-adapters": true } }, reference: { nodes: [
      { path: feature, kind: "directory" as const, role: "feature", module: "feature", open: true, presence: "optional" as const },
      { path: empty, kind: "directory" as const, role: "ports", module: "ports-and-adapters", open: true, presence: "optional" as const },
      { path: required, kind: "directory" as const, role: "domain", module: "feature", open: true, required: true, presence: "required" as const },
      ...[starter, declaration, edited].map((file) => ({ path: file, kind: "file" as const, role: "application", module: "feature",
        open: true, presence: "optional" as const, contentKind: "starter" as const, templateId: "seed.starter.app-routes", templateVersion: 1,
        description: "Assemble application routes from feature public APIs here." })),
    ] } };
    const rules = { ...Object.fromEntries(["STRUCTURE-003", "STRUCTURE-004", "STRUCTURE-005", "STRUCTURE-006", "STRUCTURE-007", "PLACEMENT-003"].map((id) => [id, false])), "STRUCTURE-014": true, "DEAD-006": true };
    const run = () => checkPortableStructure({ root, scope, rules, selection: observeRepositorySelection(root),
      isUntouchedTemplate: isUntouchedOptionalSeedCommentTemplate });

    expect(run().filter(({ ruleId }) => ruleId === "STRUCTURE-014").map(({ location }) => location?.file)).toEqual([marker]);
    expect(run().filter(({ ruleId }) => ruleId === "DEAD-006").map(({ location }) => location?.file)).toEqual([starter]);
    expect(checkPortableStructure({ root, scope, rules: { ...rules, "STRUCTURE-014": { enabled: true, exceptions: [marker] } },
      selection: observeRepositorySelection(root), isUntouchedTemplate: isUntouchedOptionalSeedCommentTemplate })
      .filter(({ ruleId }) => ruleId === "STRUCTURE-014")).toEqual([]);

    const source = `${empty}/orders.ts`;
    fs.writeFileSync(path.join(root, source), "export {}\n");
    execFileSync("git", ["add", source], { cwd: root });
    expect(run().filter(({ ruleId }) => ruleId === "STRUCTURE-014").map(({ location }) => location?.file)).toEqual([marker]);

    fs.writeFileSync(path.join(root, `${feature}/.gitkeep`), "");
    execFileSync("git", ["add", `${feature}/.gitkeep`], { cwd: root });
    expect(run().filter(({ ruleId }) => ruleId === "STRUCTURE-014").map(({ location }) => location?.file)).toEqual([`${feature}/.gitkeep`, marker]);

    fs.writeFileSync(path.join(root, `${empty}/local-only.ts`), "export {}\n");
    fs.mkdirSync(path.join(root, feature, "local-only"), { recursive: true });
    fs.writeFileSync(path.join(root, `${feature}/local-only/.gitkeep`), "");
    expect(run().filter(({ ruleId }) => ruleId === "STRUCTURE-014").map(({ location }) => location?.file)).toEqual([`${feature}/.gitkeep`, marker]);
  });

  it("skips ignored automatic findings while retaining declared required entries", () => {
    const root = fixture();
    const moduleRoot = "src/modules/orders";
    fs.mkdirSync(path.join(root, moduleRoot, "domain"), { recursive: true });
    fs.writeFileSync(path.join(root, moduleRoot, "domain", "ignored.ts"), "export {};\n");
    fs.writeFileSync(path.join(root, moduleRoot, "public.ts"), "export {};\n");
    fs.writeFileSync(path.join(root, ".gitignore"), "src/modules/orders/domain/ignored.ts\nsrc/modules/orders/public.ts\n");
    const scope = { name: "orders", root: moduleRoot, layers: { domain: `${moduleRoot}/domain` },
      portable: { extensions: { "workflow-state": true } }, publicEntry: `${moduleRoot}/public.ts`,
      reference: { nodes: [{ path: `${moduleRoot}/domain`, kind: "directory" as const, role: "domain", module: "workflow-state", open: false, required: true }] } };
    expect(checkPortableStructure({ root, scope, respectGitignore: false }).some(({ location }) => location?.file === `${moduleRoot}/domain/ignored.ts`)).toBe(true);
    const selected = checkPortableStructure({ root, scope });
    expect(selected.some(({ location }) => location?.file === `${moduleRoot}/domain/ignored.ts`)).toBe(false);
    expect(selected.some(({ ruleId }) => ruleId === "STRUCTURE-005")).toBe(false);
  });
  it("matches STRUCTURE-001 controls against the configured expected source path", () => {
    const root = fixture();
    const rules = { "STRUCTURE-001": { enabled: true, exceptions: ["apps/api/src"] } };
    expect(checkSourceDirectory({ root, defaultDirectory: "apps/api/src", ruleControls: rules })).toEqual([]);
    expect(checkSourceDirectory({ root, defaultDirectory: "apps/api/src" }).map(({ ruleId, location }) => [ruleId, location?.file]))
      .toEqual([["STRUCTURE-001", "apps/api/src"]]);
  });

  it("matches exceptions against expected missing S paths and checks the exact custom public entry", () => {
    const root = fixture();
    const moduleRoot = "apps/api/src/modules/orders";
    fs.mkdirSync(path.join(root, moduleRoot), { recursive: true });
    const scope = {
      name: "orders",
      root: moduleRoot,
      portable: { extensions: { "workflow-state": true } },
      layers: { domain: `${moduleRoot}/domain` },
      publicEntry: `${moduleRoot}/public.ts`,
      reference: { nodes: [{ path: `${moduleRoot}/domain`, kind: "directory" as const, role: "domain", module: "workflow-state", open: false, required: true }] },
    };

    const excepted = checkPortableStructure({ root, scope, rules: {
      "STRUCTURE-004": { enabled: true, exceptions: [`${moduleRoot}/domain`] },
      "STRUCTURE-005": { enabled: true, exceptions: [`${moduleRoot}/public.ts`] },
    } });
    expect(excepted).toEqual([]);

    const active = checkPortableStructure({ root, scope });
    expect(active.map(({ ruleId, location }) => [ruleId, location?.file])).toEqual([
      ["STRUCTURE-004", `${moduleRoot}/domain`],
      ["STRUCTURE-005", `${moduleRoot}/public.ts`],
    ]);
  });

  it("matches K entrypoint controls at the exact configured file, including alternatives", () => {
    const root = fixture();
    fs.mkdirSync(path.join(root, "src/features/orders"), { recursive: true });
    const baseRules = {
      "STRUCTURE-003": false, "STRUCTURE-004": false, "STRUCTURE-005": true,
      "STRUCTURE-006": false, "STRUCTURE-007": false, "PLACEMENT-003": false,
    };
    const check = (entrypoints: string[], exceptions: string[] = []) => checkReferenceStructure({
      root, architecture: {}, paths: { source: "src", features: "src/features" },
      rules: { ...baseRules, "BOUNDARY-007": { enabled: true, options: { entrypoints } },
        "STRUCTURE-005": { enabled: true, exceptions } },
    });

    expect(check(["public.ts"]).map(({ ruleId, location }) => [ruleId, location?.file]))
      .toEqual([["STRUCTURE-005", "src/features/orders/public.ts"]]);
    expect(check(["public.ts"], ["src/features/orders/public.ts"])).toEqual([]);
    expect(check(["public.ts", "index.ts"], ["src/features/orders/public.ts"]).map(({ location }) => location?.file))
      .toEqual(["src/features/orders/index.ts"]);
  });

  it("does not cascade missing module roots into required children or public entries", () => {
    const root = fixture();
    const moduleRoot = "apps/api/src/modules/orders";
    const findings = checkPortableStructure({ root, scope: {
      name: "orders", root: moduleRoot, layers: { domain: `${moduleRoot}/domain` },
      portable: { extensions: { "workflow-state": true } },
      publicEntry: `${moduleRoot}/public.ts`,
      reference: { nodes: [{ path: `${moduleRoot}/domain`, kind: "directory", role: "domain", module: "workflow-state", open: false, required: true }] },
    } });

    expect(findings).toEqual([]);
  });

  it("checks only declared required paths, closed children, and non-test files in assets", () => {
    const root = fixture();
    const moduleRoot = "packages/core/src";
    const domain = `${moduleRoot}/domain`;
    fs.mkdirSync(path.join(root, domain), { recursive: true });
    fs.mkdirSync(path.join(root, `${moduleRoot}/application`), { recursive: true });
    fs.mkdirSync(path.join(root, `${moduleRoot}/assets`), { recursive: true });
    fs.writeFileSync(path.join(root, `${domain}/undeclared.ts`), "export {};\n");
    fs.writeFileSync(path.join(root, `${moduleRoot}/application/use-case.ts`), "export {};\n");
    fs.writeFileSync(path.join(root, `${moduleRoot}/assets/behavior.ts`), "export {};\n");
    fs.writeFileSync(path.join(root, `${moduleRoot}/assets/example.test.ts`), "export {};\n");
    const findings = checkPortableStructure({ root, scope: {
      name: "core", root: moduleRoot,
      portable: { extensions: { "workflow-state": true } },
      layers: { domain, assets: `${moduleRoot}/assets`, optional: `${moduleRoot}/optional` },
      // Package structure allows multiple entries; this path is only set for S.
      reference: { nodes: [
        { path: domain, kind: "directory", role: "domain", module: "workflow-state", open: false, required: false },
        { path: `${moduleRoot}/application`, kind: "directory", role: "application", open: false, required: false },
        { path: `${moduleRoot}/optional`, kind: "directory", role: "optional", open: true, required: false },
      ] },
    }, files: [{ path: `${moduleRoot}/assets/example.test.ts`, testOnly: true }] });

    expect(findings.map(({ ruleId, location }) => [ruleId, location?.file])).toEqual([
      ["STRUCTURE-006", `${domain}/undeclared.ts`],
      ["PLACEMENT-003", `${moduleRoot}/assets/behavior.ts`],
    ]);
  });

  it("uses only the selected module requirements from a real portable server scope", () => {
    const root = fixture();
    const portable = createPortableArchitecture({ "workflow-state": true }, { "workflow-engine": "xstate" });
    const architecture = {
      profile: "module-layered" as const, version: 1 as const,
      directories: { source: "src", units: "src/modules", tests: "tests", shared: "src/shared", bootstrap: "src/bootstrap", assembly: "src/assembly", plugins: "src/plugins" },
      layers: { domain: "domain", application: "application", infrastructure: "infrastructure", composition: "composition", presentation: "presentation" },
      modules: { orders: { portsAndAdapters: false, portable } }, entries: { public: "index.ts" },
    };
    const application: RepositoryModel["applications"][number] = {
      id: "api", workspaceId: "api", root: "apps/api", profile: { id: "node-server", version: 1 },
      owner: { kind: "application", applicationId: "api", workspaceId: "api" },
      architecture, testing: null, scaffolding: null, rules: {},
      paths: { source: "apps/api/src", units: "apps/api/src/modules", tests: "apps/api/tests" },
      support: "architecture", unitKind: "module", roles: architecture.layers,
      units: [{ id: "orders", kind: "module", path: "apps/api/src/modules/orders",
        owner: { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" } }],
    };
    const scope = portableScopes({ application })[0];
    if (!scope) throw new Error("Expected a portable server module scope.");
    const allNodes = scope.reference?.nodes ?? [];
    expect(allNodes.some((node) => node.module === "workflow-state")).toBe(true);
    const generatedApplicationNode = allNodes.find((node) => node.module === "application" && node.open === false && node.kind === "directory");
    if (!generatedApplicationNode) throw new Error("Expected generated application structure in the portable reference.");
    fs.mkdirSync(path.join(root, generatedApplicationNode.path), { recursive: true });
    fs.writeFileSync(path.join(root, generatedApplicationNode.path, "outside.ts"), "export {};\n");
    const invalidFeature = `${application.paths.units}/bad.name`;
    fs.mkdirSync(path.join(root, invalidFeature), { recursive: true });
    const findings = checkPortableStructure({ root, scope, featureRoot: application.paths.units });
    const closedFindings = findings.filter(({ ruleId }) => ruleId === "STRUCTURE-006");
    expect(closedFindings).toEqual([]);
    expect(findings.filter(({ ruleId }) => ruleId === "STRUCTURE-007").map(({ location }) => location?.file)).toEqual([invalidFeature]);
  });
});
