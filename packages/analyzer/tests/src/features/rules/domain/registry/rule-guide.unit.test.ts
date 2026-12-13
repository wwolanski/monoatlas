import { expect, it } from "vitest";

import { getRepositoryRuleLocations, getRuleGuide } from "@monoatlas/analyzer/architecture";
import { lintMessageRegistry } from "@monoatlas/analyzer/registry";

it("preserves the registered IDs and distinguishes project validation from rules", () => {
  const guide = getRuleGuide();
  expect(guide.map(({ code }) => code)).toEqual(Object.values(lintMessageRegistry).flatMap((category) => Object.values(category).map(({ code }) => code)));
  expect(guide.filter(({ kind }) => kind === "project-validation").map(({ code }) => code)).toEqual(["TYPECHECK-001"]);
  expect(guide.find(({ code }) => code === "IMPORT-002")?.fix).toBe("Replace the relative specifier with the equivalent alias path.");
  expect(guide.find(({ code }) => code === "BOUNDARY-001")).toMatchObject({ category: "architecture", categoryLabel: "Architecture", groupOrder: 0, family: "BOUNDARY", groupId: "module-boundaries", group: "Module and layer boundaries" });
});

it("indexes direct links for all workspace types without promoting unknown applications", () => {
  const link = (ruleId: string, path: string, applicability: "applicable" | "unknown" = "applicable") => ({ ruleId, applicability, target: { paths: [path] } });
  const result = getRepositoryRuleLocations({
    applications: [
      { references: [{ nodes: [{ path: "client/orders", rules: ["BOUNDARY-001"] }] }],
        ruleApplications: [link("BOUNDARY-001", "client/orders"), link("API-002", "client", "unknown")] },
      { references: [], ruleApplications: [link("BOUNDARY-001", "api/orders")] },
    ],
    packages: [{ ruleApplications: [link("BOUNDARY-001", "packages/orders")] }],
    system: { ruleApplications: [link("API-008", "api")] },
  });
  expect([...result.get("BOUNDARY-001") ?? []]).toEqual(["client/orders", "api/orders", "packages/orders"]);
  expect(result.has("API-002")).toBe(false);
  expect([...result.get("API-008") ?? []]).toEqual(["api"]);
});
