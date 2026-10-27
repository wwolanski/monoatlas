import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { getRegistryRows } from "@web/features/registry/domain/registry-data.js";
import { catalogCountLabel, filterRows } from "@web/features/registry/ui/model/registry-catalog.js";
import { RuleInspector } from "@web/features/registry/ui/components/rule-inspector.js";

describe("rule catalog contract presentation", () => {
  it("counts project validation separately when the catalog is filtered", () => {
    const rows = getRegistryRows().filter((row) => ["IMPORT-001", "IMPORT-002", "TYPECHECK-001"].includes(row.code));
    expect(catalogCountLabel(rows)).toBe("2 rules · 1 project validation");
    expect(catalogCountLabel(filterRows(rows, "TYPECHECK-001", "", false, "code")))
      .toBe("0 rules · 1 project validation");
    expect(catalogCountLabel(filterRows(rows, "IMPORT-001", "", false, "code")))
      .toBe("1 rule · 0 project validations");
  });

  it("searches declared family and subject even when they differ from the old ID family", () => {
    const rows = getRegistryRows({ architecture: { placement: {
      code: "PLACEMENT-100", family: "PLACEMENT", subject: "responsibility-location",
    } } });
    expect(filterRows(rows, "PLACEMENT", "", false, "code").map((row) => row.code)).toEqual(["PLACEMENT-100"]);
    expect(filterRows(rows, "responsibility-location", "", false, "code").map((row) => row.code)).toEqual(["PLACEMENT-100"]);
  });

  it("shows the project validation kind, family and subject in the inspector", () => {
    vi.stubGlobal("ResizeObserver", class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    });
    const row = getRegistryRows().find((entry) => entry.code === "TYPECHECK-001") ?? null;
    render(<RuleInspector row={row} />);
    expect(screen.getByText("Entry kind")).toBeInTheDocument();
    expect(screen.getAllByText("Project validation")).toHaveLength(2);
    expect(screen.getByText("Family")).toBeInTheDocument();
    expect(screen.getByText("TYPECHECK", { exact: true })).toBeInTheDocument();
    expect(screen.getByText("Subject")).toBeInTheDocument();
    expect(screen.getByText("project", { exact: true })).toBeInTheDocument();
  });
});
