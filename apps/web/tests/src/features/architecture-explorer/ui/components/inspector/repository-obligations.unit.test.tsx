import { Theme } from "@radix-ui/themes";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { RepositoryObligations } from "@web/features/architecture-explorer/ui/components/inspector/repository-obligations.js";
import type { AnalysisReviewProjection, RepositoryModelInspection } from "@monoatlas/analyzer/architecture";

const applications = [{
  id: "STATE-014:application:web:orders",
  ruleId: "STATE-014",
  applicability: "applicable",
  target: { owner: "orders", paths: ["apps/web/src/features/orders/state"] },
  execution: { status: "not-run" },
}] as unknown as RepositoryModelInspection["ruleApplications"];

describe("repository obligation projection", () => {
  it("keeps the declared requirement, optional tree role, and unevaluated evidence distinct in text", () => {
    render(<RepositoryObligations applications={applications} treeRole="ui" report={null} onSelectPath={() => undefined} />, { wrapper: Theme });

    const section = screen.getByTestId("repository-obligations");
    expect(within(section).getByText("Declared requirements")).toBeInTheDocument();
    expect(within(section).getByText("STATE-014")).toBeInTheDocument();
    expect(within(section).getByText("STATE-014:application:web:orders")).toBeInTheDocument();
    expect(within(section).getByText("orders", { exact: true })).toBeInTheDocument();
    expect(within(section).getByText("apps/web/src/features/orders/state")).toBeInTheDocument();
    expect(within(section).getByText("Optional tree role:", { exact: false })).toBeInTheDocument();
    expect(within(section).getByText("ui", { exact: true })).toBeInTheDocument();
    expect(within(section).getByText("Analysis evidence:", { exact: false })).toBeInTheDocument();
    expect(within(section).getByText("not run; no report is imported.")).toBeInTheDocument();
  });

  it("keeps a stale matched diagnostic visibly stale", () => {
    const report = {
      source: { freshness: "current" },
      freshness: { status: "stale", configuration: { status: "stale" }, input: { status: "current" } },
      analysis: { diagnostics: [{ ruleApplicationId: "STATE-014:application:web:orders", ruleId: "STATE-014",
        location: { file: "apps/web/src/features/orders/state/store.ts" }, message: "No production consumer was found." }] },
    } as unknown as AnalysisReviewProjection;
    render(<RepositoryObligations applications={applications} treeRole="ui" report={report} onSelectPath={() => undefined} />, { wrapper: Theme });

    const section = screen.getByTestId("repository-obligations");
    expect(within(section).getByText("Stale report evidence")).toBeInTheDocument();
    expect(within(section).getByText("No production consumer was found.")).toBeInTheDocument();
    expect(within(section).getByText("Analysis evidence:", { exact: false })).toBeInTheDocument();
    expect(within(section).getByText("Imported report · review stale · report says current")).toBeInTheDocument();
  });

  it("requires owner and target path for a legacy diagnostic without an application ID", () => {
    const report = {
      source: { freshness: "current" },
      freshness: { status: "current", configuration: { status: "current" }, input: { status: "unknown" } },
      analysis: { diagnostics: [
        { ruleId: "STATE-014", owner: "orders", location: { file: "apps/web/src/features/orders/state/store.ts" }, message: "Matched by owner and target." },
        { ruleId: "STATE-014", owner: "orders", location: { file: "apps/web/src/features/orders/state/store.ts" }, message: "Matched by owner and target." },
        { ruleId: "STATE-014", owner: "billing", location: { file: "apps/web/src/features/orders/state/other.ts" }, message: "Other owner." },
        { ruleId: "STATE-014", owner: "orders", location: { file: "apps/web/src/features/billing/store.ts" }, message: "Outside target." },
      ] },
    } as unknown as AnalysisReviewProjection;
    render(<RepositoryObligations applications={applications} treeRole="ui" report={report} onSelectPath={() => undefined} />, { wrapper: Theme });

    const section = screen.getByTestId("repository-obligations");
    expect(within(section).getAllByText("Matched by owner and target.")).toHaveLength(1);
    expect(within(section).queryByText("Other owner.")).not.toBeInTheDocument();
    expect(within(section).queryByText("Outside target.")).not.toBeInTheDocument();
  });

  it("keeps a report's current claim separate from unknown review freshness", () => {
    const report = {
      source: { freshness: "current" },
      freshness: { status: "unknown", configuration: { status: "current" }, input: { status: "unknown" } },
      analysis: { diagnostics: [] },
    } as unknown as AnalysisReviewProjection;
    render(<RepositoryObligations applications={applications} treeRole="ui" report={report} onSelectPath={() => undefined} />, { wrapper: Theme });

    const section = screen.getByTestId("repository-obligations");
    expect(within(section).getByText("Report says current; review freshness is unknown")).toBeInTheDocument();
    expect(within(section).getByText("Imported report · review unknown · report says current")).toBeInTheDocument();
  });

  it("states when no rule applications or tree role were supplied", () => {
    render(<RepositoryObligations applications={[]} treeRole={null} report={null} onSelectPath={() => undefined} />, { wrapper: Theme });

    const section = screen.getByTestId("repository-obligations");
    expect(within(section).getByText("No rule applications are attached to this inspection.")).toBeInTheDocument();
    expect(within(section).getByText("No role is assigned to this tree location.")).toBeInTheDocument();
    expect(within(section).getByText("not run; no report is imported.")).toBeInTheDocument();
  });
});
