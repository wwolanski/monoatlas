import { describe, expect, it } from "vitest";

import { createSeedDesignFromPreset, createSeedProject } from "@monoatlas/analyzer/architecture";

describe("scenario source identity", () => {
  it.each([
    ["warehouse-management", "inventory"],
    ["point-of-sale", "checkout"],
  ].flatMap(([preset, owner]) => [true, false].flatMap((starters) =>
    ["colocated", "directory"].map((selectors) => [preset, owner, starters, selectors] as [string, string, boolean, string]))))(
    "keeps %s examples distinct from starters (owner=%s, starters=%s, selectors=%s)",
    (preset, owner, starters, selectors) => {
      const project = createSeedProject(createSeedDesignFromPreset(preset, {
        applications: { client: { kind: "react-client", root: "apps/client" } },
        architecture: { layers: { application: "logic", ui: "ui" }, features: {
          [owner]: { decisions: { "state-selectors": selectors, "ui-state-selectors": selectors } },
        } },
        selection: { starters },
      }));
      const files = project.entries.filter((entry) => entry.kind === "file");
      const examples = files.filter((entry) => entry.contentKind === "example");
      const paths = new Set(files.map((entry) => entry.path));
      expect(examples.length).toBeGreaterThan(20);
      expect(paths.size).toBe(files.length);
      expect(new Set(files.map((entry) => `${entry.owner}:${entry.nodeId}`)).size).toBe(files.length);
      for (const entry of examples) {
        const filename = entry.path.split("/").at(-1);
        expect(filename).toMatch(/^_[a-z0-9-]+(?:\.types)?\.example\.(?:(?:unit|integration|e2e)\.test\.)?[a-z]+$/);
        expect(entry).toMatchObject({ required: false, presence: "optional" });
        expect(entry.exampleSet).toBeTruthy();
        expect(entry.provenance).toContainEqual(expect.objectContaining({ kind: "example", id: entry.exampleSet }));
        const imports = [...entry.content!.matchAll(/from ["'](@\/[^"']+)["']/g)];
        for (const [, specifier] of imports) {
          const target = `apps/client/src/${specifier.slice(2)}`;
          expect([target, target.replace(/\.js$/, ".ts"), target.replace(/\.js$/, ".tsx")].some((path) => paths.has(path)),
            `${entry.path} imports missing source ${specifier}`).toBe(true);
        }
      }
      const store = `apps/client/src/features/${owner}/logic/state/store`;
      expect(paths.has(`${store}/_cart-store.example.ts`)).toBe(true);
      expect(paths.has(`${store}/store.ts`)).toBe(starters);
      const directory = `apps/client/src/features/${owner}/logic/state/selectors`;
      expect(paths.has(`${directory}/_cart-selectors.example.ts`)).toBe(selectors === "directory");
      expect(paths.has(`${directory}/selectors.ts`)).toBe(starters && selectors === "directory");
      expect(files.some((entry) => entry.contentKind === "starter")).toBe(starters);
    },
  );
});
