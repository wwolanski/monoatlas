/*
 * @scenario-id partial-project-discovery
 * @targets package:analyzer
 * @scenario A broken compiler or reference affects its dependent projects while independent owners retain their graph.
 * @flow Read explicit project configs, resolve imports using available projects, and report unavailable evidence separately.
 * @expect Healthy aliases and genuine missing dependencies remain observable without cascading missing-dependency findings on failed owners.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { discoverWorkspaceProjects } from "#src/features/analysis/composition/operations/projects.js";
import { resolveRepositoryModel } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { linkConsumerTypeScript } from "../../../../../scripts/acceptance/fixtures/typescript.mjs";
import { buildWorkspaceProjectGraph } from "../../../src/features/analysis/infrastructure/typescript/workspace-projects.js";
import { runWorkspaceTypecheck } from "../../../src/features/analysis/infrastructure/typescript/workspace-typecheck.js";
import { createResolverContext } from "../../../src/features/repository/application/resolver-context.js";
import { observeWorkspaceImports } from "../../../src/features/repository/composition/operations/workspace.js";
import { discoverWorkspaceInventory } from "../../../src/features/repository/composition/operations/workspace.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function fixture({ brokenConfig = true, cycle = false, dependency = false, linkTypeScript = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-project-isolation-"));
  roots.push(root);
  if (linkTypeScript) linkConsumerTypeScript(root);
  const write = (file: string, value: unknown) => {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, typeof value === "string" ? value : JSON.stringify(value));
  };
  const ids = ["good", "broken", "independent"];
  const authored = repositoryModelConfig({ apps: [], packages: [], unmanaged: [],
    servers: ids.map((id) => ({ id, workspaceId: id, root: `apps/${id}`, units: [] })) });
  authored.tooling.typescript.projects = ids.map((id) => `apps/${id}/tsconfig.json`);
  authored.tooling.tools.typecheck.projects = [...authored.tooling.typescript.projects];
  authored.tooling.tools.typecheck.enabled = true;
  const config = { ...authored, model: resolveRepositoryModel(authored), tooling: {
    ...authored.tooling,
    paths: Object.fromEntries(Object.entries(authored.tooling.paths).filter((entry): entry is [string, string] => typeof entry[1] === "string")),
    testing: { ...authored.tooling.testing, roots: [], packages: [] },
  } };
  write("package.json", { name: "isolation", private: true, workspaces: ["apps/*"] });
  for (const id of ids) {
    write(`apps/${id}/package.json`, { name: id, type: "module" });
    write(`apps/${id}/src/main.ts`, `import { value } from '@${id}/value.js';\nimport 'missing-dependency';\nexport { value };\n`);
    write(`apps/${id}/src/value.ts`, "export const value = 1;\n");
    const references = id === "good" && (dependency || cycle) ? [{ path: "../broken" }]
      : id === "broken" && cycle ? [{ path: "../good" }] : [];
    write(`apps/${id}/tsconfig.json`, { compilerOptions: { module: "NodeNext", moduleResolution: "NodeNext", strict: true,
      paths: { [`@${id}/*`]: [`./src/*`] } }, include: ["src/**/*.ts"], references });
  }
  if (brokenConfig) write("apps/broken/tsconfig.json", "not-json\n");
  const inventory = discoverWorkspaceInventory({ root, config });
  return { root, config, inventory };
}

describe("project discovery isolation", () => {
  it.each([false, true])("keeps healthy graphs and marks failed owner imports unknown (reverse=%s)", (reverse) => {
    const { root, config, inventory } = fixture();
    if (reverse) {
      config.tooling.typescript.projects.reverse();
      config.tooling.tools.typecheck.projects.reverse();
    }
    const found = discoverWorkspaceProjects({ root, config, inventory });
    expect(found.projects.map(({ workspaceId }) => workspaceId).sort()).toEqual(["good", "independent"]);
    expect(found.errors).toMatchObject([{ project: "apps/broken/tsconfig.json", workspaceId: "broken", kind: "project-graph" }]);
    const graph = observeWorkspaceImports({ root, config, inventory, projects: found.projects.map((project) => ({ ...project, owner: inventory.nodes.find((node) => node.id === project.workspaceId)?.owner ?? undefined })),
      projectErrors: found.errors.map((issue) => ({ project: "project" in issue && typeof issue.project === "string" ? issue.project : undefined, workspaceId: "workspaceId" in issue ? issue.workspaceId : undefined })), resolverContext: createResolverContext() });
    const edge = (id: string, specifier: string) => graph.edges.find((item) => item.path === `apps/${id}/src/main.ts` && item.specifier === specifier);
    expect(edge("good", "@good/value.js")).toMatchObject({ status: "resolved", sourceTarget: "apps/good/src/value.ts" });
    expect(edge("good", "missing-dependency")).toMatchObject({ status: "unresolved" });
    expect(edge("broken", "@broken/value.js")).toMatchObject({ status: "unknown" });
    expect(edge("broken", "missing-dependency")).toMatchObject({ status: "unknown" });
    expect(graph.prerequisites.some(({ field }) => field === "apps/broken/src/main.ts")).toBe(false);
    expect(graph.unknown.some((item) => "path" in item && item.path === "apps/broken/src/main.ts")).toBe(true);
  });

  it("excludes a failed reference and its dependent while keeping an independent project", () => {
    const { root, config, inventory } = fixture({ dependency: true });
    const found = discoverWorkspaceProjects({ root, config, inventory });
    expect(found.projects.map(({ workspaceId }) => workspaceId)).toEqual(["independent"]);
    expect(found.errors.map((error) => "workspaceId" in error ? error.workspaceId : undefined).sort()).toEqual(["broken", "good"]);
    expect(() => buildWorkspaceProjectGraph(root, inventory, config.tooling.typescript.projects)).toThrow("'{' expected.");
  });

  it("retains known project membership beside a failed project of the same owner", () => {
    const { root, config } = fixture({ brokenConfig: false });
    const child = path.join(root, "apps/good/unavailable");
    fs.mkdirSync(child, { recursive: true });
    fs.writeFileSync(path.join(child, "tsconfig.json"), "not-json\n");
    fs.writeFileSync(path.join(child, "unknown.ts"), "import '@good/value.js';\n");
    config.tooling.typescript.projects = ["apps/good/tsconfig.json", "apps/good/unavailable/tsconfig.json"];
    config.tooling.tools.typecheck.projects = [];
    const inventory = discoverWorkspaceInventory({ root, config });
    const found = discoverWorkspaceProjects({ root, config, inventory });
    expect(found.errors).toMatchObject([{ workspaceId: "good", project: "apps/good/unavailable/tsconfig.json" }]);
    const graph = observeWorkspaceImports({ root, config, inventory, projects: found.projects.map((project) => ({ ...project, owner: inventory.nodes.find((node) => node.id === project.workspaceId)?.owner ?? undefined })),
      projectErrors: found.errors.map((issue) => ({ project: "project" in issue && typeof issue.project === "string" ? issue.project : undefined, workspaceId: "workspaceId" in issue ? issue.workspaceId : undefined })), resolverContext: createResolverContext() });
    expect(graph.edges.find(({ path: file, specifier }) => file === "apps/good/src/main.ts" && specifier === "@good/value.js"))
      .toMatchObject({ status: "resolved", sourceTarget: "apps/good/src/value.ts" });
    expect(graph.edges.find(({ path: file }) => file === "apps/good/unavailable/unknown.ts")).toMatchObject({ status: "unknown" });
  });

  it("isolates a reference cycle without inventing successful nodes or edges", () => {
    const { root, config, inventory } = fixture({ brokenConfig: false, cycle: true });
    const graph = buildWorkspaceProjectGraph(root, inventory, config.tooling.typescript.projects, { allowPartial: true });
    expect([...graph.projects.keys()]).toEqual(["apps/independent/tsconfig.json"]);
    expect(graph.edges).toEqual([]);
    expect(graph.errors?.some(({ message }) => message.includes("cycle"))).toBe(true);
  });

  it("continues actual typecheck for healthy owners and keeps failure coverage unknown", () => {
    const { root, config, inventory } = fixture({ linkTypeScript: true });
    fs.appendFileSync(path.join(root, "apps/good/src/main.ts"), 'export const invalid: number = "wrong";\n');
    const result = runWorkspaceTypecheck(root, config, inventory, 30000);
    expect(result.records.some(({ owner, status }) => "applicationId" in owner && owner.applicationId === "good" && status === "completed")).toBe(true);
    expect(result.records.some(({ owner, status, scope }) => "applicationId" in owner && owner.applicationId === "broken" && status === "failed" && scope.coverage === "unknown")).toBe(true);
    expect(result.projects.nodes.map(({ id }) => id).sort()).toEqual(["apps/good/tsconfig.json", "apps/independent/tsconfig.json"]);
    expect(result.errors.some(({ project }) => project === "apps/broken/tsconfig.json")).toBe(true);
    expect(result.diagnostics.some(({ ruleId, location }) => ruleId === "TYPECHECK-001" && location?.file === "apps/good/src/main.ts")).toBe(true);
  });
});
