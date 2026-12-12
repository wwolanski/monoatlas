import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { BrowserFastifyRouteInspection } from "@monoatlas/cli/operations";
import { FastifyRouteReview } from "@explorer/features/operations/ui/components/fastify-route-review.js";
import { readFastifyRouteReview } from "@explorer/features/operations/ui/model/fastify-route-review.model.js";

const inspection = {
  apiVersion: "monoatlas.fastify-route-inspection/v1",
  applicationId: "api",
  fingerprint: `sha256:${"a".repeat(64)}`,
  coveragePaths: ["server/src/app/plugins"],
  inputs: [],
  routes: [
    { method: "POST", url: "/orders", status: "new", declaration: null, observed: [{ file: "server/src/orders/routes.ts", line: 42, column: 1,
      path: "server/src/orders/routes.ts", kind: "business", owner: { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" },
      method: "POST", url: "/orders", reachable: true, synthetic: false,
      schema: { body: "bound", params: "missing", query: "missing", response: { state: "bound", responses: [{ status: 204, contentType: null }], unsupported: [] } } }],
      proposal: { file: "src/orders/routes.ts", kind: "business", method: "POST", url: "/orders", body: true, query: false,
        success: [{ status: 204, contentType: null }], errors: [] }, source: null, weakens: false, issues: [] },
    { method: "GET", url: "/orders/:id", status: "changed", declaration: { file: "src/orders.ts", kind: "business", method: "GET", url: "/orders/:id",
      body: false, query: true, success: [{ status: 200, contentType: "application/json" }], errors: [{ status: 404, contentType: "application/json" }] },
      observed: [{ file: "server/src/orders/routes.ts", line: 61, column: 1, path: "server/src/orders/routes.ts", kind: "business", owner: { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" },
        method: "GET", url: "/orders/:id", reachable: true, synthetic: false,
        schema: { body: "missing", params: "bound", query: "bound", response: { state: "bound", responses: [{ status: 200, contentType: "application/json" }], unsupported: [] } } }],
      proposal: { file: "src/orders.ts", kind: "business", method: "GET", url: "/orders/:id", body: false, query: true,
        success: [{ status: 200, contentType: "application/json" }], errors: [] }, source: "manual", weakens: true,
      issues: ["No observed schema for declared response 404 application/json."] },
    { method: "GET", url: "/health", status: "unchanged", declaration: { file: "src/health.ts", kind: "technical", method: "GET", url: "/health", body: false, query: false, success: [], errors: [] }, observed: [{ file: "server/src/health.ts", line: 2, column: 1,
      path: "server/src/health.ts", kind: "technical", method: "GET", url: "/health", reachable: true, synthetic: false,
      owner: { kind: "application", applicationId: "api", workspaceId: "api" }, schema: { body: "missing", params: "missing", query: "missing",
        response: { state: "missing", responses: [], unsupported: [] } } }],
      proposal: null, source: "manual", weakens: false, issues: [] },
    { method: "PUT", url: "/inventory", status: "changed", declaration: { file: "src/inventory.ts", kind: "business", method: "PUT", url: "/inventory", body: false, query: false, success: [], errors: [] }, observed: [],
      proposal: { file: "src/inventory.ts", kind: "business", method: "PUT", url: "/inventory", body: false, query: false, success: [], errors: [] }, source: "openapi", weakens: false, issues: [] },
  ],
      unknown: [{ reason: "A dynamic wrapper could not be resolved." }],
  errors: [],
} satisfies BrowserFastifyRouteInspection;

describe("Fastify route review", () => {
  it("parses a structured route inspection and rejects incomplete output", () => {
    expect(readFastifyRouteReview(JSON.stringify(inspection))).toMatchObject({
      applicationId: "api",
      fingerprint: inspection.fingerprint,
      routes: expect.arrayContaining([expect.objectContaining({ method: "POST", status: "new" })]),
    });
    expect(readFastifyRouteReview("output was truncated")).toBeNull();
    expect(readFastifyRouteReview(JSON.stringify({ applicationId: "api", routes: [] }))).toBeNull();
  });

  it("lets the user select only proposed changes and review the plan destination", async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn();
    const onCreatePlan = vi.fn();
    const onPlanPathChange = vi.fn();
    const renderReview = (selected: string[]) => <FastifyRouteReview data={inspection} selected={selected} onToggle={onToggle}
      planPath=".monoatlas/fastify-routes-plan.json" onPlanPathChange={onPlanPathChange} onCreatePlan={onCreatePlan} disabled={false} />;
    const view = render(renderReview([]));

    const candidate = screen.getByRole("checkbox", { name: "Select POST /orders" });
    expect(candidate).not.toBeChecked();
    expect(screen.queryByRole("checkbox", { name: "Select GET /health" })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "Select PUT /inventory" })).not.toBeInTheDocument();
    const weakening = screen.getByRole("checkbox", { name: "Select GET /orders/:id, accepting weaker requirements" });
    expect(weakening).toBeInTheDocument();
    expect(screen.getByText("This proposal weakens an existing requirement.")).toBeVisible();
    expect(screen.getByText("Error responses: 404 application/json")).toBeVisible();
    expect(screen.getByText("Success responses: 204 (no content)")).toBeVisible();
    expect(screen.getAllByText("Error responses: none").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Owner: unit orders/).length).toBeGreaterThan(0);
    expect(screen.getByText("No observed schema for declared response 404 application/json.")).toBeVisible();
    await user.click(candidate);
    expect(onToggle).toHaveBeenCalledWith("POST /orders");
    expect(screen.getByText("A dynamic wrapper could not be resolved.")).toBeVisible();
    await user.type(screen.getByRole("textbox", { name: "Plan file" }), "-new");
    expect(onPlanPathChange).toHaveBeenCalled();
    view.rerender(renderReview(["POST /orders"]));
    await user.click(screen.getByRole("button", { name: "Create review plan for 1 route" }));
    expect(onCreatePlan).toHaveBeenCalledOnce();
  });
});
