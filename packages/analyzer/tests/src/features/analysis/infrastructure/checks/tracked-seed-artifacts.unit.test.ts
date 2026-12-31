import { describe, expect, it } from "vitest";

import { auditTrackedArchitectureMarkers, auditUntouchedOptionalSeedTemplates } from "#src/features/analysis/infrastructure/checks/tracked-seed-artifacts.js";
import { isUntouchedOptionalSeedCommentTemplate } from "#src/features/seed/index.js";

const root = "apps/shop/src/features/orders";
const marker = `${root}/application/ports/.gitkeep`;
const run = (input: Partial<Parameters<typeof auditTrackedArchitectureMarkers>[0]> = {}) => auditTrackedArchitectureMarkers({
  targetRoots: [root],
  declaredPaths: [{ path: `${root}/application/ports`, kind: "directory", presence: "optional" }],
  entries: [{ path: `${root}/application/ports`, kind: "directory" }, { path: marker, kind: "file" }],
  trackedPaths: new Set([marker]),
  ...input,
});

describe("tracked architecture marker audit", () => {
  it("warns on a tracked marker preserving an optional empty declared directory", () => {
    expect(run()).toEqual([{ path: marker, directory: `${root}/application/ports`, reason: "optional-empty-directory" }]);
  });

  it("warns when a marker sits beside a real file or above a populated branch", () => {
    expect(run({ entries: [
      { path: `${root}/application/ports`, kind: "directory" },
      { path: marker, kind: "file" },
      { path: `${root}/application/ports/orders.ts`, kind: "file" },
    ], trackedPaths: new Set([marker, `${root}/application/ports/orders.ts`]) })).toMatchObject([{ path: marker, reason: "directory-has-other-children" }]);

    expect(run({ entries: [
      { path: root, kind: "directory" },
      { path: `${root}/.gitkeep`, kind: "file" },
      { path: `${root}/application/ports`, kind: "directory" },
      { path: `${root}/application/ports/orders.ts`, kind: "file" },
    ], trackedPaths: new Set([`${root}/.gitkeep`, `${root}/application/ports/orders.ts`]) })).toMatchObject([
      { path: `${root}/.gitkeep`, reason: "directory-has-other-children" },
    ]);
  });

  it("keeps an empty required marker and warns if that required directory has a child", () => {
    const required = [{ path: `${root}/application/ports`, kind: "directory" as const, required: true }];
    expect(run({ declaredPaths: required })).toEqual([]);
    expect(run({ declaredPaths: required, entries: [
      { path: `${root}/application/ports`, kind: "directory" },
      { path: marker, kind: "file" },
      { path: `${root}/application/ports/orders.ts`, kind: "file" },
    ], trackedPaths: new Set([marker, `${root}/application/ports/orders.ts`]) })).toMatchObject([{ path: marker, reason: "directory-has-other-children" }]);
  });

  it("requires exact Git tracking and stays within the selected declared architecture", () => {
    expect(run({ trackedPaths: new Set() })).toEqual([]);
    expect(run({ entries: [
      { path: `${root}/application/ports`, kind: "directory" },
      { path: marker, kind: "file" },
      { path: `${root}/application/ports/local.ts`, kind: "file" },
    ] })).toEqual([{ path: marker, directory: `${root}/application/ports`, reason: "optional-empty-directory" }]);
    expect(run({ targetRoots: ["apps/other/src/features" ] })).toEqual([]);
    expect(run({ declaredPaths: [] })).toEqual([]);
  });
});

describe("optional starter template audit", () => {
  it("recognizes only tracked, byte-exact optional comment templates with known versions", () => {
    const content = "/**\n * Assemble application routes from feature public APIs here.\n * Add router-specific code only when the routing integration is selected.\n */\n";
    const nodes = [
      { path: "src/features/orders/application/routes.ts", kind: "file" as const, role: "application", description: "routes",
        presence: "optional" as const, contentKind: "starter", templateId: "seed.starter.app-routes", templateVersion: 1 },
      { path: "src/features/orders/application/routes.d.ts", kind: "file" as const, role: "application", description: "routes",
        presence: "optional" as const, contentKind: "starter", templateId: "seed.starter.app-routes", templateVersion: 1 },
      { path: "src/features/orders/application/edited.ts", kind: "file" as const, role: "application", description: "routes",
        presence: "optional" as const, contentKind: "starter", templateId: "seed.starter.app-routes", templateVersion: 1 },
      { path: "src/features/orders/application/unknown.ts", kind: "file" as const, role: "application", description: "routes",
        presence: "optional" as const, contentKind: "starter", templateId: "seed.starter.app-routes", templateVersion: 99 },
    ];
    const entries = [
      { path: nodes[0].path, kind: "file" as const, content },
      { path: nodes[1].path, kind: "file" as const, content },
      { path: nodes[2].path, kind: "file" as const, content: content + "// author note\n" },
      { path: nodes[3].path, kind: "file" as const, content },
    ];
    expect(auditUntouchedOptionalSeedTemplates({ declaredPaths: nodes, entries, trackedPaths: new Set(entries.map(({ path }) => path)),
      isUntouchedTemplate: isUntouchedOptionalSeedCommentTemplate }))
      .toEqual([{ path: nodes[0].path, role: "application", templateId: "seed.starter.app-routes", templateVersion: 1 }]);
    expect(auditUntouchedOptionalSeedTemplates({ declaredPaths: nodes, entries, trackedPaths: new Set(),
      isUntouchedTemplate: isUntouchedOptionalSeedCommentTemplate })).toEqual([]);
  });
});
