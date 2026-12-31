// Architecture groups describe the subject users browse for in the catalog.
// The registry category and rule families remain part of the rule contract.
const architectureGroups = [
  { id: "module-boundaries", label: "Module and layer boundaries", families: ["BOUNDARY"] },
  { id: "module-public-apis", label: "Module public APIs", families: ["API"] },
  { id: "ports-and-adapters", label: "Ports and adapters", rules: [
    "API-006", "API-010", "API-011", "API-012", "BOUNDARY-038", "BOUNDARY-039", "BOUNDARY-040", "BOUNDARY-041", "BOUNDARY-042", "BOUNDARY-063",
    "BOUNDARY-059", "BOUNDARY-060", "BOUNDARY-061", "BOUNDARY-062", "STRUCTURE-008", "STRUCTURE-009", "STRUCTURE-010",
    "API-027", "API-028", "BOUNDARY-077",
  ] },
  { id: "workspaces-and-packages", label: "Workspaces and packages", rules: [
    "API-007", "API-015", "BOUNDARY-069", "BOUNDARY-017", "BOUNDARY-018", "BOUNDARY-043", "BOUNDARY-044", "BOUNDARY-045", "BOUNDARY-046",
    "API-021", "BOUNDARY-073", "BOUNDARY-070", "BOUNDARY-071", "BOUNDARY-072", "STRUCTURE-011", "STRUCTURE-012", "STRUCTURE-013",
  ] },
  { id: "state-and-workflows", label: "State and workflows", families: ["STATE", "PURITY"], rules: [
    "BOUNDARY-014", "BOUNDARY-015", "BOUNDARY-026", "BOUNDARY-027", "BOUNDARY-028", "BOUNDARY-029",
    "BOUNDARY-030", "BOUNDARY-031", "BOUNDARY-032",
  ] },
  { id: "presentation-and-styles", label: "Presentation and styles", families: ["PLACEMENT", "STYLE"], rules: [
    "BOUNDARY-033", "BOUNDARY-034", "STRUCTURE-015", "REACT-043",
  ] },
  { id: "http-and-server-startup", label: "HTTP and server startup", families: ["HTTP", "SERVER"], rules: [
    "BOUNDARY-051", "BOUNDARY-056", "BOUNDARY-057", "BOUNDARY-058", "TOOLING-010",
  ] },
  { id: "scheduled-jobs", label: "Scheduled jobs", families: ["SCHEDULE"] },
  { id: "queue-workers", label: "Queue workers", families: ["WORKER"] },
  { id: "system-contracts", label: "System contracts", families: ["ARTIFACT", "ENV", "AUTH"], rules: ["API-008", "API-009"] },
];

type CatalogGroup = Readonly<{ id: string; label: string; order: number }>;
const groupsByRule = new Map<string, CatalogGroup>();
const groupsByFamily = new Map<string, CatalogGroup>();
architectureGroups.forEach(({ id, label, rules = [], families = [] }, order) => {
  const group = Object.freeze({ id, label, order });
  for (const rule of rules) groupsByRule.set(rule, group);
  for (const family of families) groupsByFamily.set(family, group);
});

export function getRuleCatalogGroup(category: string, { code, family }: { code: string; family: string }): CatalogGroup | undefined {
  if (category !== "architecture") return undefined;
  return groupsByRule.get(code) ?? groupsByFamily.get(family);
}
