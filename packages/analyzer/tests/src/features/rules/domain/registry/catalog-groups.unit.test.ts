import { describe, expect, it } from "vitest";

import { getRuleCatalogGroup } from "#src/features/rules/domain/registry/catalog-groups.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

describe("rule catalog groups", () => {
  it("places every architecture rule in a topic", () => {
    const groups = Object.values(lintMessageRegistry.architecture)
      .map((rule) => getRuleCatalogGroup("architecture", rule));
    expect(groups).not.toContain(undefined);
    expect(new Set(groups.map((group) => group?.id))).toEqual(new Set([
      "module-boundaries", "module-public-apis", "ports-and-adapters", "workspaces-and-packages",
      "state-and-workflows", "presentation-and-styles", "http-and-server-startup",
      "scheduled-jobs", "queue-workers", "system-contracts",
    ]));
  });

  it.each([
    ["BOUNDARY-001", "module-boundaries"],
    ["API-005", "module-public-apis"],
    ["API-006", "ports-and-adapters"],
    ["BOUNDARY-017", "workspaces-and-packages"],
    ["BOUNDARY-031", "state-and-workflows"],
    ["BOUNDARY-034", "presentation-and-styles"],
    ["BOUNDARY-057", "http-and-server-startup"],
    ["SCHEDULE-002", "scheduled-jobs"],
    ["WORKER-002", "queue-workers"],
    ["API-008", "system-contracts"],
  ])("lists %s under %s by the requirement's topic", (code, groupId) => {
    const rule = Object.values(lintMessageRegistry.architecture).find((definition) => definition.code === code);
    if (!rule) throw new Error(`Missing rule ${code}`);
    expect(getRuleCatalogGroup("architecture", rule)?.id).toBe(groupId);
  });

  it("keeps other registry categories outside Architecture subcategories", () => {
    expect(getRuleCatalogGroup("tests", { code: "CUSTOM-001", family: "BOUNDARY" })).toBeUndefined();
  });
});
