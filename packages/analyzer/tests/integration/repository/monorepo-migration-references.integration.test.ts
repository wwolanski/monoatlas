/*
 * @scenario-id monoatlas-analyzer-repository-monorepo-migration-references
 * @targets package:analyzer
 * @scenario rewrites moved-file internal references, incoming public API imports, and renamed package prefixes
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: rewrites moved-file internal references, incoming public API imports, and renamed package prefixes
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { observeMonorepoChange } from "../../../src/features/changes/composition/monorepo-change-observation.js";
import { contentFingerprint, observeChangePath } from "../../../src/features/changes/infrastructure/repository/change-observation.js";
import { planMonorepoMigrationReferences } from "../../../src/features/changes/infrastructure/repository/monorepo-migration-references.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function write(root: string, filename: string, source: string) {
  const target = path.join(root, filename);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, source);
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-monorepo-migration-"));
  roots.push(root);
  write(root, "src/feature.js", 'import util from "./util.js?raw";\nimport api from "@old/core/sub";\nexport { util, api };\n');
  write(root, "src/util.js", "export default 1;\n");
  write(root, "apps/web/consumer.js", "import feature from \"@/feature.js\";\n");
  const observation = {
    entries: ["src/feature.js", "src/util.js", "apps/web/consumer.js"].map((filename) => observeChangePath(root, filename)),
    imports: [
      { path: "src/feature.js", line: 1, specifier: "./util.js?raw", sourceTarget: "src/util.js", status: "resolved", via: "relative" },
      { path: "src/feature.js", line: 2, specifier: "@old/core/sub", sourceTarget: null, status: "resolved", packageName: "@old/core" },
      { path: "apps/web/consumer.js", line: 1, specifier: "@/feature.js", sourceTarget: "src/feature.js", status: "resolved", via: "ts-paths" },
    ] as { path: string; line: number; host?: string; specifier: string; sourceTarget: string | null; status: string; via?: string; packageName?: string }[],
    limitations: [],
  };
  return { root, observation };
}

describe("monorepo migration reference planning", () => {
  it("rewrites moved-file internal references, incoming public API imports, and renamed package prefixes", () => {
    const { root, observation } = fixture();
    const result = planMonorepoMigrationReferences({ root, parsed: {}, observation,
      moves: [{ from: "src/feature.js", to: "packages/core/feature.js" }, { from: "src/util.js", to: "packages/shared/util.js" }],
      packageRename: { from: "@old/core", to: "@new/core" },
      publicEntries: { "src/feature.js": "@scope/core/feature" },
    });

    expect(result.blockers).toEqual([]);
    const movedText = result.updates.find((update) => update.path === "src/feature.js")!.contents;
    expect(movedText).toContain('"../shared/util.js?raw"');
    expect(movedText).toContain('"@new/core/sub"');
    expect(result.updates.find((update) => update.path === "apps/web/consumer.js")!.contents).toBe('import feature from "@scope/core/feature";\n');
    for (const update of result.updates) {
      expect(update.sourceFingerprint).toBe(contentFingerprint(fs.readFileSync(path.join(root, update.path))));
      expect(update.contentFingerprint).toBe(contentFingerprint(update.contents));
    }
  });

  it("blocks computed references in a moved source and fingerprints them as relevant", () => {
    const { root, observation } = fixture();
    write(root, "src/feature.js", 'const target = "./util.js";\nimport(target);\n');
    const result = planMonorepoMigrationReferences({ root, parsed: {}, observation: {
      ...observation,
      entries: [observeChangePath(root, "src/feature.js"), ...observation.entries.filter((entry) => entry.path !== "src/feature.js")],
      imports: [],
    }, moves: [{ from: "src/feature.js", to: "packages/core/feature.js" }] });

    expect(result.updates).toEqual([]);
    expect(result.blockers).toEqual(expect.arrayContaining([expect.objectContaining({ code: "computed-dependency", path: "src/feature.js" })]));
  });

  it("deduplicates browser and node facts for the same literal range", () => {
    const { root, observation } = fixture();
    observation.imports.push({ ...observation.imports[0], host: "node" });
    observation.imports[0].host = "browser";
    const result = planMonorepoMigrationReferences({ root, parsed: {}, observation,
      moves: [{ from: "src/feature.js", to: "packages/core/feature.js" }, { from: "src/util.js", to: "packages/shared/util.js" }] });
    const update = result.updates.find((entry) => entry.path === "src/feature.js");

    expect(result.blockers).toEqual([]);
    expect(update!.contents.match(/\.\.\/shared\/util\.js\?raw/g)).toHaveLength(1);
  });

  it("does not parse moved JSON assets and preserves bare package imports to moved targets", () => {
    const { root, observation } = fixture();
    write(root, "assets/manifest.json", "{\"entry\": \"not source code\"}\n");
    write(root, "apps/web/consumer.js", 'import feature from "@scope/core/feature";\n');
    observation.entries.push(observeChangePath(root, "assets/manifest.json"));
    observation.imports = observation.imports.filter((edge) => edge.path !== "apps/web/consumer.js");
    observation.imports.push({ path: "apps/web/consumer.js", line: 1, specifier: "@scope/core/feature",
      sourceTarget: "src/feature.js", packageName: "@scope/core", via: "package-export", status: "resolved", host: "browser" });
    const result = planMonorepoMigrationReferences({ root, parsed: {}, observation, moves: [
      { from: "assets/manifest.json", to: "packages/core/manifest.json" },
      { from: "src/feature.js", to: "packages/core/feature.js" },
    ] });

    expect(result.blockers).toEqual([]);
    expect(result.updates.map((update) => update.path)).not.toContain("assets/manifest.json");
    expect(result.updates.map((update) => update.path)).not.toContain("apps/web/consumer.js");
  });

  it("blocks location metadata and extensionless index ambiguities after moves", () => {
    const { root, observation } = fixture();
    write(root, "src/feature.js", 'import util from "./util";\nconsole.log(import.meta.url, __dirname);\n');
    write(root, "src/util.js", "export default 1;\n");
    write(root, "packages/shared/util/index.ts", "export default 2;\n");
    const currentObservation = {
      ...observation,
      entries: [observeChangePath(root, "src/feature.js"), observeChangePath(root, "src/util.js"),
        observeChangePath(root, "packages/shared/util/index.ts")],
      imports: [{ path: "src/feature.js", line: 1, specifier: "./util", sourceTarget: "src/util.js", status: "resolved", via: "relative" }],
      limitations: [],
    };
    const result = planMonorepoMigrationReferences({ root, parsed: { ...{ configVersion: 2 }, tooling: { alias: "@", paths: { source: "." } } },
      observation: currentObservation, moves: [{ from: "src/feature.js", to: "packages/core/feature.js" },
        { from: "src/util.js", to: "packages/shared/util.js" }] });

    expect(result.updates).toEqual([]);
    expect(result.blockers).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "path-sensitive-reference", path: "src/feature.js" }),
      expect.objectContaining({ code: "projected-resolution-ambiguous", path: "src/feature.js" }),
    ]));
  });

  it("fingerprints manifest-declared consumers and unresolved imports inside actual consumers", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-monorepo-observer-"));
    roots.push(root);
    const config = repositoryModelConfig({ apps: [{ id: "app", workspaceId: "app", root: "apps/app", units: [] }], servers: [],
      packages: [{ id: "lib", workspaceId: "lib", root: "packages/lib", name: "@scope/lib", capabilities: ["node"] }], unmanaged: [] });
    config.tooling.typescript.projects = [];
    config.tooling.typescript.manifest = [];
    config.tooling.tools.typecheck.projects = [];
    write(root, "package.json", JSON.stringify({ name: "repo", private: true, packageManager: "pnpm@9.0.0", workspaces: ["packages/*", "apps/*"] }));
    write(root, "packages/lib/package.json", JSON.stringify({ name: "@scope/lib", version: "1.0.0", exports: { ".": "./src/index.js" } }));
    write(root, "apps/app/package.json", JSON.stringify({ name: "app", dependencies: { "@scope/lib": "workspace:*" } }));
    write(root, "packages/lib/src/index.js", "export const value = 1;\n");
    write(root, "apps/app/src/main.js", 'import("./" + process.env.TARGET);\n');
    const observation = observeMonorepoChange(root, config, { scope: { owner: { id: "lib" }, path: "packages/lib" }, change: { kind: "configure-package", packageId: "lib" } });

    expect(observation.manager).toBe("pnpm");
    expect(observation.consumers).toContain("app");
    expect(observation.entries.map((entry) => entry.path)).toContain("apps/app/src/main.js");
    expect(observation.imports).toEqual(expect.arrayContaining([expect.objectContaining({ path: "apps/app/src/main.js", status: "unknown" })]));
  });
});
