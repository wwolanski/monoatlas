import { describe, expect, it } from "vitest";

import { createReferenceArchitecture, getArchitectureSeedPlan } from "#src/public/architecture.js";

const mapperPath = "features/orders/ui/model/mappers";
const formatterPath = "features/orders/ui/model/formatters";

describe("presentation model layout decisions", () => {
  it.each([
    ["colocated", "colocated", []],
    ["colocated", "directory", [["feature.ui-model-formatters", formatterPath, "formatter"]]],
    ["directory", "colocated", [["feature.ui-model-mappers", mapperPath, "mapper"]]],
    ["directory", "directory", [
      ["feature.ui-model-mappers", mapperPath, "mapper"],
      ["feature.ui-model-formatters", formatterPath, "formatter"],
    ]],
  ])("resolves independent mapper=%s and formatter=%s layouts", (mappers, formatters, expected) => {
    const reference = createReferenceArchitecture({
      featureName: "orders",
      paths: { source: "client", features: "client/features" },
      architecture: {
        layers: { ui: "ui" },
        features: { orders: { decisions: {
          "ui-model": "directory",
          "ui-model-mappers": mappers,
          "ui-model-formatters": formatters,
        } } },
      },
    });
    const model = reference.nodes.find(({ nodeId }) => nodeId === "feature.ui-model");
    expect(model).toMatchObject({ path: "client/features/orders/ui/model", presence: "optional", uiRole: "model" });

    const mapped = reference.nodes.filter(({ nodeId }) => ["feature.ui-model-mappers", "feature.ui-model-formatters"].includes(nodeId));
    expect(mapped.map(({ nodeId, path, uiRole, presence, open }) => [nodeId, path, uiRole, presence, open])).toEqual(expected.map(([id, path, role]) => [
      id,
      `client/${path}`,
      role,
      "optional",
      true,
    ]));

    const seed = getArchitectureSeedPlan(reference, { selection: { starters: true } });
    const root = "client/features/orders/ui/model";
    expect(seed.entries.find(({ path }) => path === `${root}/view-model.ts`)).toMatchObject({ contentKind: "starter", required: false, uiRole: "model" });
    const starters = [["mapper", mappers], ["formatter", formatters]].map(([role, placement]) => ({
      role, placement, entry: seed.entries.find(({ path }) => path === `${root}/${role}s/${role}s.ts`),
    }));
    expect(starters.map(({ role, placement, entry }) => ({ role, placement, present: Boolean(entry), contentKind: entry?.contentKind, required: entry?.required, uiRole: entry?.uiRole })))
      .toEqual(starters.map(({ role, placement }) => placement === "directory"
        ? { role, placement, present: true, contentKind: "starter", required: false, uiRole: role }
        : { role, placement, present: false, contentKind: undefined, required: undefined, uiRole: undefined }));
    const withoutStarters = getArchitectureSeedPlan(reference, { selection: { starters: false } });
    expect(withoutStarters.entries.some(({ path }) => path === root || path.startsWith(`${root}/`))).toBe(false);
    expect(seed.entries.some(({ path }) => path.endsWith("/ui/components/view-model.ts"))).toBe(false);
  });

  it.each(["colocated", "directory"])("allows excluding the %s model starter without requiring an empty folder", (placement) => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: { decisions: { "ui-model": placement } } });
    const starter = reference.nodes.find(({ nodeId }) => nodeId === `feature.view-model-${placement}`)!;
    const location = placement === "directory" ? "model" : "components";
    expect(starter).toMatchObject({ path: `src/features/orders/ui/${location}/view-model.ts`, presence: "optional", seedSelection: "file" });
    expect(getArchitectureSeedPlan(reference, { selection: { starters: true } }).entries.find(({ path }) => path === starter.path))
      .toMatchObject({ contentKind: "starter", required: false });
    const excluded = getArchitectureSeedPlan(reference, { selection: { excluded: [{ nodeId: starter.nodeId, owner: "orders" }] } });
    expect(excluded.entries.some(({ path }) => path === starter.path)).toBe(false);
    expect(placement !== "directory" || !excluded.entries.some(({ path }) => path.endsWith("/ui/model"))).toBe(true);
  });

  it("keeps mapper and formatter choices feature-overridable and unavailable with colocated models", () => {
    const featureOverride = createReferenceArchitecture({
      featureName: "orders",
      architecture: { features: { orders: { decisions: {
        "ui-model": "directory",
        "ui-model-mappers": "directory",
        "ui-model-formatters": "colocated",
      } } } },
    });
    expect(featureOverride.decisionRecord.filter(({ id }) => id.startsWith("ui-model-")).map(({ id, value, active }) => [id, value, active])).toEqual([
      ["ui-model-mappers", "directory", true],
      ["ui-model-formatters", "colocated", true],
    ]);

    expect(() => createReferenceArchitecture({
      featureName: "orders",
      architecture: { features: { orders: { decisions: {
        "ui-model": "colocated",
        "ui-model-mappers": "directory",
      } } } },
    })).toThrow(/requires ui-model=directory/);
  });
});
