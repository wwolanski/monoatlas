/** Fixed role-to-role module boundaries shared by client, package and server evaluators. */
const boundaryRules: Readonly<Record<string, Readonly<Record<string, string>>>> = Object.freeze({
  domain: Object.freeze({ application: "BOUNDARY-001", infrastructure: "BOUNDARY-002", ui: "BOUNDARY-003",
    composition: "BOUNDARY-013", presentation: "BOUNDARY-054", "shared-ui": "BOUNDARY-022", "shared-transport": "BOUNDARY-023" }),
  application: Object.freeze({ infrastructure: "BOUNDARY-004", ui: "BOUNDARY-005",
    composition: "BOUNDARY-013", presentation: "BOUNDARY-055", "shared-ui": "BOUNDARY-022", "shared-transport": "BOUNDARY-023" }),
  ui: Object.freeze({ infrastructure: "BOUNDARY-006", composition: "BOUNDARY-013", "shared-transport": "BOUNDARY-023" }),
  infrastructure: Object.freeze({ ui: "BOUNDARY-009", composition: "BOUNDARY-013", presentation: "BOUNDARY-048" }),
  presentation: Object.freeze({ infrastructure: "BOUNDARY-047", composition: "BOUNDARY-013" }),
  shared: Object.freeze({ "app-wiring": "BOUNDARY-020", feature: "BOUNDARY-019", composition: "BOUNDARY-020", module: "BOUNDARY-052",
    "shared-ui": "BOUNDARY-022", "shared-transport": "BOUNDARY-023" }),
  "shared-ui": Object.freeze({ "shared-transport": "BOUNDARY-023" }),
  feature: Object.freeze({ composition: "BOUNDARY-021", "app-wiring": "BOUNDARY-053" }),
});

/** Return the single requirement for an observed role edge, if the pair is covered. */
export function moduleLayerBoundaryRule(sourceRole: string | null | undefined, targetRole: string | null | undefined): string | null {
  return sourceRole && targetRole ? boundaryRules[sourceRole]?.[targetRole] ?? null : null;
}
