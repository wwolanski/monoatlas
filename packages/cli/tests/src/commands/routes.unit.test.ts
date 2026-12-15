import { beforeEach, describe, expect, it, vi } from "vitest";

const { inspectFastifyRoutes, planRepositoryChange, saveRepositoryChangePlan } = vi.hoisted(() => ({
  inspectFastifyRoutes: vi.fn(),
  planRepositoryChange: vi.fn(),
  saveRepositoryChangePlan: vi.fn(),
}));

vi.mock(import("@monoatlas/analyzer/http"), () => ({ inspectFastifyRoutes }));
vi.mock(import("@monoatlas/analyzer/workspace"), () => ({ planRepositoryChange, saveRepositoryChangePlan }));

import { runRoutesCommand } from "#cli/commands/routes.js";

const inspection = {
  apiVersion: "monoatlas.fastify-route-inspection/v1",
  applicationId: "api",
  fingerprint: `sha256:${"a".repeat(64)}`,
  routes: [
    { method: "POST", url: "/orders", status: "new", declaration: null, observed: [], proposal: { method: "POST", url: "/orders" }, source: null },
    { method: "GET", url: "/orders/:id", status: "changed", declaration: {}, observed: [], proposal: { method: "GET", url: "/orders/:id" }, source: "manual" },
    { method: "GET", url: "/health", status: "unchanged", declaration: {}, observed: [], proposal: null, source: "manual" },
  ],
  unknown: [],
  errors: [],
};

describe("routes command", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    inspectFastifyRoutes.mockReturnValue(inspection);
    planRepositoryChange.mockReturnValue({ status: "reviewable", operations: [] });
    saveRepositoryChangePlan.mockReturnValue({ path: ".monoatlas/changes/routes.json" });
  });

  it("prints the shared analyzer inventory as read-only output", () => {
    const output: string[] = [];
    const result = runRoutesCommand({ root: "/fixture", forwarded: ["api"], write: (value) => output.push(value) });
    expect(inspectFastifyRoutes).toHaveBeenCalledWith({ root: "/fixture", applicationId: "api" });
    expect(JSON.parse(output[0])).toEqual(inspection);
    expect(result.ok).toBe(true);
    expect(planRepositoryChange).not.toHaveBeenCalled();
  });

  it("requires reviewed route selections and passes the exact inspected fingerprint to planning", () => {
    const output: string[] = [];
    runRoutesCommand({ root: "/fixture", forwarded: ["api", "--adopt", "post /orders", "--adopt=GET /orders/:id",
      "--expected-fingerprint", inspection.fingerprint, "--save", ".monoatlas/changes/routes.json"], write: (value) => output.push(value) });

    expect(planRepositoryChange).toHaveBeenCalledWith({ root: "/fixture", change: {
      kind: "configure-fastify-routes", scope: { kind: "application", applicationId: "api" },
      routes: [{ method: "POST", url: "/orders" }, { method: "GET", url: "/orders/:id" }],
      expectedFingerprint: inspection.fingerprint,
    } });
    expect(saveRepositoryChangePlan).toHaveBeenCalledWith({ root: "/fixture", plan: { status: "reviewable", operations: [] },
      target: ".monoatlas/changes/routes.json" });
    expect(JSON.parse(output[0])).toHaveProperty("saved.path", ".monoatlas/changes/routes.json");
  });

  it("rejects stale reviewed inventories and routes without complete proposals", () => {
    const staleOutput: string[] = [];
    const stale = runRoutesCommand({ root: "/fixture", forwarded: ["api", "--adopt", "POST /orders", "--expected-fingerprint", "sha256:stale"],
      write: (value) => staleOutput.push(value) });
    expect(stale.ok).toBe(false);
    expect(JSON.parse(staleOutput[0])).toHaveProperty("errors.0.code", "ROUTE_INVENTORY_CHANGED");

    const unchangedOutput: string[] = [];
    const unchanged = runRoutesCommand({ root: "/fixture", forwarded: ["api", "--adopt", "GET /health"],
      write: (value) => unchangedOutput.push(value) });
    expect(unchanged.ok).toBe(false);
    expect(JSON.parse(unchangedOutput[0])).toHaveProperty("errors.0.message", expect.stringContaining("no complete adoptable proposal"));
    expect(planRepositoryChange).not.toHaveBeenCalled();
  });

  it("keeps OpenAPI owned routes in their specification workflow", () => {
    inspectFastifyRoutes.mockReturnValue({ ...inspection, routes: [
      { method: "POST", url: "/orders", status: "changed", declaration: {}, observed: [],
        proposal: { method: "POST", url: "/orders" }, source: "openapi" },
    ] });
    const output: string[] = [];
    const result = runRoutesCommand({ root: "/fixture", forwarded: ["api", "--adopt", "POST /orders"], write: (value) => output.push(value) });
    expect(result.ok).toBe(false);
    expect(JSON.parse(output[0])).toHaveProperty("errors.0.message", expect.stringContaining("owned by an OpenAPI declaration"));
    expect(planRepositoryChange).not.toHaveBeenCalled();
  });

  it("requires a separate explicit selection to weaken an existing contract", () => {
    const weakening = { method: "GET", url: "/orders/:id", status: "changed", declaration: {
      file: "src/orders.ts", kind: "business", method: "GET", url: "/orders/:id", body: false, query: false,
      success: [{ status: 200, contentType: "application/json" }], errors: [{ status: 404, contentType: "application/json" }],
    }, observed: [], proposal: { file: "src/orders.ts", kind: "business", method: "GET", url: "/orders/:id", body: false,
      query: false, success: [{ status: 200, contentType: "application/json" }], errors: [] }, source: "manual", weakens: true, issues: [
      "No observed schema for declared response 404 application/json.",
    ] };
    inspectFastifyRoutes.mockReturnValue({ ...inspection, routes: [weakening] });
    const standardOutput: string[] = [];
    const standard = runRoutesCommand({ root: "/fixture", forwarded: ["api", "--adopt", "GET /orders/:id"], write: (value) => standardOutput.push(value) });
    expect(standard.ok).toBe(false);
    expect(JSON.parse(standardOutput[0])).toHaveProperty("errors.0.message", expect.stringContaining("--adopt-weaker"));
    expect(planRepositoryChange).not.toHaveBeenCalled();

    runRoutesCommand({ root: "/fixture", forwarded: ["api", "--adopt-weaker", "GET /orders/:id"], write: () => {} });
    expect(planRepositoryChange).toHaveBeenCalledWith({ root: "/fixture", change: {
      kind: "configure-fastify-routes", scope: { kind: "application", applicationId: "api" },
      routes: [{ method: "GET", url: "/orders/:id", allowWeakening: true }], expectedFingerprint: inspection.fingerprint,
    } });
  });

  it("shows contract before and after plus review issues in text output", () => {
    const changed = { ...inspection.routes[1], declaration: {
      file: "src/orders.ts", kind: "business", method: "GET", url: "/orders/:id", body: false, query: true,
      success: [{ status: 200, contentType: "application/json" }], errors: [{ status: 404, contentType: "application/json" }],
    }, proposal: { file: "src/orders.ts", kind: "business", method: "GET", url: "/orders/:id", body: false, query: true,
      success: [{ status: 200, contentType: "application/json" }], errors: [] }, issues: ["No observed schema for declared response 404 application/json."] };
    inspectFastifyRoutes.mockReturnValue({ ...inspection, routes: [changed] });
    const output: string[] = [];
    runRoutesCommand({ root: "/fixture", forwarded: ["api"], format: "text", write: (value) => output.push(value) });
    expect(output[0]).toContain("Before: business · src/orders.ts · body schema no · query schema yes");
    expect(output[0]).toContain("errors: 404 application/json");
    expect(output[0]).toContain("After:  business · src/orders.ts");
    expect(output[0]).toContain("Review issue: No observed schema for declared response 404 application/json.");
  });
});
